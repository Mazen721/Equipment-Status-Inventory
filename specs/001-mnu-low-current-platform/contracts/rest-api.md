# REST API Contracts: MNU Low-Current Systems & Digital Transformation Platform

**Base URL & `VITE_API_URL` Convention**: `/api` appears **exactly once** across dev proxy, REST contract, and production:
- Local Vite dev: `VITE_API_URL=/api` (proxied by `vite.config.ts` to `http://localhost:4000/api`)
- Vercel production: `VITE_API_URL=https://<railway-api-domain>/api`
- `client/src/lib/api-client.ts` ALWAYS appends resource paths **without** a leading `/api` (e.g., `${VITE_API_URL}/buildings`, `${VITE_API_URL}/inspections/sync`).

**Authentication (Single Mechanism)**: `Authorization: Bearer <jwt>` **ONLY** (cookie-based auth is forbidden). All routes except `GET /api/health`, `POST /api/auth/login`, and `POST /api/auth/demo-login` (showcase-gated, see §1) require a valid JWT AND **re-check `user.isActive === true` against MongoDB on every request** (returning `401 UNAUTHORIZED` immediately if deactivated).  
**Login Rate Limiting**: `POST /api/auth/login` enforces `express-rate-limit` (e.g., `10` requests per `15` minutes per IP + normalized identifier), returning `429 RATE_LIMITED` with an Arabic cooldown message.  
**CORS Policy**: Allows ONLY explicit `CLIENT_URL` (plus `http://localhost:5173` in non-production) and project-scoped Vercel previews matching `^https://<VERCEL_PROJECT_SLUG>(-[a-z0-9-]+)?\.vercel\.app$` ONLY when `ALLOW_VERCEL_PREVIEWS=true` (defaults to `false` in production IaC). Bare `*.vercel.app` matching is strictly forbidden.  
**Transactional Audit Integrity**: Every mutating endpoint commits its data write AND its append-only `AuditEntry` inside **one MongoDB transaction** (or an equivalent transactional outbox rule on single-node dev instances). Logins, authenticated file downloads, and report exports also write `AuditEntry` records.  
**Validation & Error Envelope**: Every request body/query is validated against `shared/` `Zod` schemas. Errors return:
```json
{
  "error": {
    "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | CONFLICT | BUSINESS_RULE_VIOLATION | RATE_LIMITED | PASSWORD_CHANGE_REQUIRED",
    "messageAr": "رسالة خطأ واضحة باللغة العربية للمستخدم",
    "details": []
  }
}
```

### Explicit User DTO Contracts
- **`UserDTO`** *(used in `/api/auth/login`, `/api/auth/me`, and `admin`-only `/api/users`)*:
  `{ id: string, email: string, username: string, fullNameAr: string, titleAr: string, role: "admin" | "inspector" | "executive", phone: string | null, isActive: boolean, mustChangePassword: boolean, createdAt: string, updatedAt: string }` *(no `passwordHash`, no `avatarUrl` — initials only)*
- **`UserDirectoryItemDTO`** *(used in `GET /api/users/directory` for inspector/executive dropdowns)*:
  `{ id: string, fullNameAr: string, role: "admin" | "inspector" | "executive" }`

---

## 1. Health, Authentication, Users & Vendors

| Method & Path | Roles | Purpose & Contract |
|---------------|-------|--------------------|
| `GET /api/health` | Public | Railway/uptime probe → `{ status: "ok", db: "connected", uploadVolumeUsagePct, demoLoginEnabled, timestamp }` (`demoLoginEnabled` mirrors the server's `ENABLE_DEMO_LOGIN` flag so the login page can show/hide its demo buttons) |
| `POST /api/auth/login` | Public *(rate-limited)* | `{ identifier, password }` → `{ token, user: UserDTO }` (internal staff only; writes login `AuditEntry`; if `user.mustChangePassword === true`, client redirects to forced password-change flow before accessing data routes) |
| `POST /api/auth/demo-login` | Public *(rate-limited)* | Showcase only — exists **only** when the server runs with `ENABLE_DEMO_LOGIN=true` (otherwise `404 NOT_FOUND`, exactly like an unknown route). `{ role }` → `{ token, user: UserDTO }` for that role's seeded demo account (planted only under `SEED_DEMO_USERS=true`; a missing/inactive demo account answers a clean Arabic `404`). No password is accepted or required; the issued token carries a demo-session claim so the forced password-change gate never applies to it, while password login for the same accounts is unchanged. Writes a login `AuditEntry` («تسجيل الدخول التجريبي») |
| `POST /api/auth/change-password` | All (`admin`, `inspector`, `executive`) | `{ currentPassword, newPassword }` → clears `mustChangePassword: false` + transactional `AuditEntry` |
| `GET /api/auth/me` | All (active) | Current authenticated `UserDTO` + unread notification count |
| `POST /api/auth/logout` | All (active) | Records sign-out `AuditEntry`; **client MUST immediately wipe Dexie IndexedDB (`assignedPointsCache`, `offlineInspectionQueue`, `offlinePhotoBlobs`), photo blobs, and stored Bearer token** (shared field tablets) |
| `GET /api/users` | **`admin` ONLY** | List full internal staff accounts (`UserDTO[]`, filterable by `role`, `isActive`) |
| `GET /api/users/directory` | All (`admin`, `inspector`, `executive`) | Minimal assignment directory returning `UserDirectoryItemDTO[]` (`id`, `fullNameAr`, `role` only) for filter & assignment dropdowns |
| `POST /api/users` | `admin` | Create internal university staff account (`admin`, `inspector`, `executive`) + transactional `AuditEntry` |
| `PATCH /api/users/:id` | `admin` | Update role, title, phone, or `isActive` state + transactional `AuditEntry` |
| `GET /api/vendors` | All | List Contractors & Suppliers Directory (`Teletech`, `WE`, `Orange`, etc.) with linked counts |
| `GET /api/vendors/:id` | All | Contractor detail + linked equipment, handover points, and open/closed obstacles |
| `POST /api/vendors` | `admin` | Create non-login contractor record + transactional `AuditEntry` |
| `PATCH /api/vendors/:id` | `admin` | Update contractor record (`userModifiedAt = now()`) + transactional `AuditEntry` |

---

## 2. Spatial Hierarchy, 22-Column Room Surveys, Floor Plans, Documents & Files

| Method & Path | Roles | Purpose & Contract |
|---------------|-------|--------------------|
| `GET /api/buildings` | All | List active (`isArchived: false`, or `includeArchived=true` for `admin`) Campus Outdoor Zone + buildings with `mdfCount`, floor counts, room smart-readiness rollups, and handover progress |
| `POST /api/buildings` | `admin` | Add new campus building (`mdfCount`, `fiberConnectivity`, etc.) + default floors + transactional `AuditEntry` |
| `PATCH /api/buildings/:id` | `admin` | Update building metadata (`fiberConnectivity`, `mdfCount`, etc., sets `userModifiedAt`) + transactional `AuditEntry` |
| `PATCH /api/buildings/:id/archive` | `admin` | `{ isArchived: boolean }` — archive/unarchive building (archived buildings excluded from rollups/matrices) + transactional `AuditEntry` |
| `GET /api/buildings/:id/floors` | All | List floors for a building (`البدروم` .. `السطح`) |
| `POST /api/buildings/:id/floors` | `admin` | Add floor to building + transactional `AuditEntry` |
| `GET /api/spaces` | All | Paginated/filtered active rooms (`buildingId`, `floorId`, `spaceType`, `attributeKey`, `attributeState` incl. `unknown`, `search`; `includeArchived=true` for `admin`) |
| `GET /api/spaces/rollups` | All | Per-building & campus-wide smart-readiness rollups across non-archived spaces (smart classrooms, interactive screens, separated `labPcCount` & `officePcCount`, Thin/Zero Clients, sub-racks, inactive electronic doors, Wi-Fi gaps — **excluding `unknown` cells from negative gap rollups**) |
| `GET /api/spaces/:id` | All | Full room profile including all 22 structured attributes (5 states incl. `unknown`, `sizeInches`, `quantity`), linked handover points, and Audit Timeline |
| `POST /api/spaces` | `admin` | Create room/space with 22-attribute profile + transactional `AuditEntry` |
| `PATCH /api/spaces/:id` | `admin`, `inspector` | Update room metadata or any of the 22 smart/low-current attributes (`userModifiedAt = now()`) + transactional `AuditEntry` |
| `PATCH /api/spaces/:id/archive` | `admin` | `{ isArchived: boolean }` — archive/unarchive space (excluded from rollups) + transactional `AuditEntry` |
| `POST /api/spaces/import-excel` | `admin` | `multipart/form-data` `.xlsx` upload (`buildingId` optional); applies general column-shift detection + row-shape validation (skipping shifted/malformed rows with Arabic row-number errors instead of silent misalignment), Building F `nameAr` fallback (`code — spaceType`), Building G merged floor carry-forward, and 22-attribute normalization; returns `{ upsertedCount, skippedUserModifiedCount, warnings[], rowErrors[] }` |
| `GET /api/spaces/export-excel` | All | Convenience alias delegating to the `spaces-survey` `ExcelJS` workbook builder (`#04143B` navy header row + bold white Cairo text, optional `buildingId` filter) and recording an `AuditEntry` (`entityType: 'report'`) |
| `GET /api/floor-plans` | All | List campus & building floor plans (`buildingId`, `floorId`) |
| `GET /api/floor-plans/:id` | All | Floor plan metadata (`currentVersion`, `pageCount`, `pageDimensions[]`, `fileId`) + all anchored markers (rooms `Space.mapPosition`, equipment `EquipmentItem.mapPosition`, handover points `HandoverPoint.mapMarker`) with live status & active obstacle counts |
| `POST /api/floor-plans` | `admin`, `inspector` | `multipart/form-data` upload new plan (`PNG`/`JPG`/`WebP`/`SVG`/`PDF`, `<=25 MB`, magic-byte content-sniffed) + transactional `AuditEntry` |
| `POST /api/floor-plans/:id/versions` | `admin`, `inspector` | Upload `v(N+1)` revision; preserves all `(xPercent, yPercent, pageNumber)` markers per Clarification 3 + transactional `AuditEntry` |
| `PATCH /api/floor-plans/:id/markers` | `admin`, `inspector` | Batch-update `(xPercent, yPercent, pageNumber)` coordinates for rooms, equipment, or handover points during "Verify / Nudge Markers" mode + transactional `AuditEntry` |
| `GET /api/documents` | All | Filterable Engineering Documents & As-Built Hub (`buildingId`, `systemId`, `docType`, `search`) |
| `POST /api/documents` | `admin`, `inspector` | Upload `v1` document (`PDF`, `DWG`, `DXF`, `XLSX`, `<=25 MB`, content-sniffed) + transactional `AuditEntry` |
| `POST /api/documents/:id/versions` | `admin`, `inspector` | Upload `v(N+1)` version preserving version history + transactional `AuditEntry` |
| `GET /api/files/:fileId` | All (Active, Authenticated) | Streams protected file from `UPLOAD_DIR` keyed by **unguessable UUID/ULID `fileId`** with `Cache-Control: private` and `X-Content-Type-Options: nosniff`. **Hardening rules**: (1) `SVG` plans are served ONLY with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`; (2) verifies **per-entity authorization** against the file's linked `FloorPlan`/`EngineeringDocument`/`InspectionRecord`/`Obstacle` (rejecting archived-only items for non-admins); (3) writes an `AuditEntry` (`entityType: 'file_download'`) for every download. |

---

## 3. Systems Catalog & MOHESR Equipment Status Inventory

| Method & Path | Roles | Purpose & Contract |
|---------------|-------|--------------------|
| `GET /api/systems` | All | List extensible Systems Registry across Low-Current, ICT Infrastructure, and Digital Systems/Licenses |
| `POST /api/systems` / `PATCH /api/systems/:id` | `admin` | Add or update system definition (`userModifiedAt = now()`) + transactional `AuditEntry` |
| `GET /api/dc-readiness` | All | MOHESR Section A — all 7 Data Center Electromechanical Readiness rows with canonical `status` (`EquipmentStatus`) and computed `hasIssue` (`status ∈ {not_delivered, delivered_not_installed, partially_operating}` or `notesFlagBlocker`) + `issuesCount` |
| `PATCH /api/dc-readiness/:systemKey` | `admin`, `inspector` | Update DC readiness row (`status`, `notesFlagBlocker`, `responsibleVendorId`, `expectedDate`, `notes`; sets `userModifiedAt`) + transactional `AuditEntry` |
| `GET /api/equipment` | All | Filterable active MOHESR Section B & campus asset/license inventory (`mohesrCategory`, `status` [5 stored states], `licenseExpiredOnly=true`, `buildingId`, `systemId`, `vendorId`, `expiringSoon`; `includeArchived=true` for `admin`) — every DTO includes derived `isLicenseExpired` and optional `mapPosition` |
| `GET /api/equipment/summary` | All | Real-time MOHESR Category × Status Summary matrix across non-archived items (`mode=items \| units`) counting the **5 stored operational statuses** PLUS a separate **`expiredLicensesOverlay`** count (`isLicenseExpired === true`), University Profile metadata, Section A issue summary, and 30-day license/warranty alerts |
| `POST /api/equipment` | `admin` | Create equipment/license record (with optional `mapPosition`) + transactional `AuditEntry` |
| `PATCH /api/equipment/:id` | `admin`, `inspector` | Update equipment/license status, location, `mapPosition`, rack U-capacity, or dates (`userModifiedAt = now()`) + transactional `AuditEntry` |
| `PATCH /api/equipment/:id/archive` | `admin` | `{ isArchived: boolean }` — archive/unarchive equipment item (excluded from Summary matrix) + transactional `AuditEntry` |
| `POST /api/equipment/import-excel` | `admin` | Bulk `.xlsx` import with NFKC normalization, column-letter cell addressing (`B`, `C`, `D`, ...), deterministic `seedKey`, loud row-shape validation (known status vocabulary + numeric quantity), placeholder vendor guard (`اسم الجهة او المقاول` → empty), and `"Delivered"` → `delivered_not_approved` (`سُلّم ولم يُعتمد`) per Clarification 1 |
| `GET /api/equipment/export-excel` | All | Convenience alias delegating to the bilingual MOHESR `mohesr-equipment` `ExcelJS` workbook builder (`#04143B` navy header rows + bold white Cairo text) and recording an `AuditEntry` (`entityType: 'report'`) |

---

## 4. Handover Plans, Offline Field Inspection, Chunked Photo Sync & Obstacle Lifecycle

| Method & Path | Roles | Purpose & Contract |
|---------------|-------|--------------------|
| `GET /api/handover-plans` | All | List building × system Handover Plans with `plannedPointCount`, planned dates vs actual `%` completion (against non-archived points), delay flags, and `approvalSnapshotId` |
| `POST /api/handover-plans` / `PATCH /api/handover-plans/:id` | `admin` | Create or update Handover Plan schedule (`plannedPointCount`, target dates, `leadInspectorId`) + transactional `AuditEntry` |
| `POST /api/handover-plans/:id/approve` | `admin` | Final Handover Approval gate (`100%` active points `passed` & `0` open obstacles, OR non-empty **admin `exceptionNotes`**); atomically creates immutable **`HandoverApprovalSnapshot`** and locks underlying points (no further point mutations permitted except admin exception notes) + transactional `AuditEntry` |
| `PATCH /api/handover-plans/:id/exception-notes` | `admin` | The ONLY permitted post-approval update on a locked plan/snapshot — appends documented **admin exception notes** to `HandoverPlan` & `HandoverApprovalSnapshot` + transactional `AuditEntry` |
| `GET /api/handover-points` | All | Filterable active Handover Points (`buildingId`, `systemId`, `floorId`, `spaceId`, `status`, `assignedInspectorId`, `vendorId`; `includeArchived=true` for `admin`); supports `mine=true` for inspector offline cache bootstrap (includes `revision` and linked open/`awaiting_retest` obstacles for offline re-tests) |
| `GET /api/handover-points/:id` | All | Point detail (`revision`, `status`, active obstacles list, `isLocked`) + inspection history + Audit Timeline |
| `POST /api/handover-points` | `admin` | Create Handover Point + transactional `AuditEntry` |
| `PATCH /api/handover-points/:id` | `admin`, `inspector` | Assign inspector (`admin`) or update map coordinates (blocked with `409 CONFLICT` if point is Final-Handover-locked) + transactional `AuditEntry` |
| `PATCH /api/handover-points/:id/archive` | `admin` | `{ isArchived: boolean }` — archive/unarchive unlocked Handover Point (excluded from progress matrix) + transactional `AuditEntry` |
| `POST /api/handover-points/import-excel` | `admin` | Bulk-import Handover Points from `.xlsx` + transactional `AuditEntry` |
| `POST /api/inspections/photos` | `admin`, `inspector` | **Chunked / Separate Photo Upload** (`multipart/form-data`, `<=10 MB`, magic-byte content-sniffed): accepts `file` + required `clientPhotoId` (UUIDv4) + `clientOperationId` (UUIDv4) BEFORE or WITH a sync batch; idempotent on `clientPhotoId`; marks `isOrphanCandidate: true` until bound to a committed inspection/obstacle (24h scheduled sweep deletes unbound orphans); returns `{ fileId, clientPhotoId, clientOperationId }` |
| `POST /api/inspections` | `admin`, `inspector` | Submit single online inspection (`passed`, `blocked` with mandatory inline `obstacle` payload + uploaded `clientPhotoIds[]`, or `not_testable`) with `clientOperationId` and `baseRevision` + transactional `AuditEntry` |
| `POST /api/inspections/sync` | `admin`, `inspector` | **Batch Offline Sync (Max 50 Operations / Batch; photos chunked separately; client drains sequentially)**: accepts `{ operations: OfflineSyncOperation[] }` covering BOTH `operationType: "inspection"` AND `operationType: "obstacle_retest"`. Each operation carries `clientOperationId`, `handoverPointId`, `baseRevision`, `clientPhotoIds[]`, and advisory `capturedAt`. **Server rules**: (1) UNIQUE DB index on `InspectionRecord.clientOperationId` and `Obstacle.clientOperationId` ensures mid-transfer retry re-applies nothing (`duplicate_noop`); (2) a `blocked` inspection MUST NOT commit until ALL referenced `clientPhotoIds[]` exist on server (`awaiting_photos`); (3) locked points return `rejected_locked`; (4) offline `passed` never overwrites active `blocked` (`conflict_preserved_blocked`); (5) offline `blocked` against already-`passed` unlocked point creates `Obstacle` in `conflict_review` + notifies `admin` & assigned inspector (`conflict_review_created`); (6) offline `obstacle_retest` enforces assigned-inspector-or-`admin` authorization and multi-obstacle pass rule. Returns per-operation `{ clientOperationId, outcome: "applied" \| "duplicate_noop" \| "awaiting_photos" \| "conflict_preserved_blocked" \| "conflict_review_created" \| "rejected_locked", pointStatus, pointRevision, obstacleId? }`. |
| `GET /api/obstacles` | All | Filterable obstacles (`status` incl. `conflict_review`, `overdueOnly`, `severity`, `buildingId`, `systemId`, `vendorId`) with computed `isOverdue` and `closureDurationDays` |
| `PATCH /api/obstacles/:id/status` | `admin`, `inspector` | Transition `open` → `in_progress` → `awaiting_retest` + transactional `AuditEntry` |
| `POST /api/obstacles/:id/resolve-conflict` | `admin` or assigned `inspector` | Resolve a `conflict_review` obstacle: `{ decision: "confirm" \| "discard", notes }` — `"confirm"` sets obstacle `open` and `HandoverPoint.status = 'blocked'` (`revision++`); `"discard"` closes conflict without regressing the `passed` point + transactional `AuditEntry` |
| `POST /api/obstacles/:id/retest` | **`admin` OR obstacle's assigned `inspector` ONLY** | Mandatory re-test (`clientOperationId`, `baseRevision`, `result: "passed" \| "blocked"`, `resolutionNotes`, `clientPhotoIds[]`; also submittable via `POST /api/inspections/sync`). Unauthorized inspectors receive `403 FORBIDDEN`. `"passed"` closes the obstacle and transitions `HandoverPoint.status = 'passed'` (`revision++`) **ONLY IF zero other `open`/`in_progress`/`awaiting_retest` obstacles remain on that point** (otherwise point stays `blocked`); `"blocked"` returns obstacle to `in_progress` + transactional `AuditEntry`. |

---

## 5. MOHESR Digital Readiness V2, Dashboards, Reports, Audit & Notifications

| Method & Path | Roles | Purpose & Contract |
|---------------|-------|--------------------|
| `GET /api/readiness` | All | Returns `ReadinessAssessment` (15 University Info fields + 4 General Notes lists + Sign-off), all active `ReadinessItem` records (`153` canonical items grouped across `6` Sections and **exactly `20` storage sub-tables** with `2.C_D` merged), section compliance scores, and live inventory-computed metric values (including `interactive_screens_count`) |
| `PATCH /api/readiness/assessment` | `admin` | Update University Information, General Notes, or Sign-off (`userModifiedAt = now()`) + transactional `AuditEntry` |
| `PATCH /api/readiness/items/:code` | `admin` | Update item `response`, `observedValueText`, `notes`, `evidenceDocumentIds`, or `remediationAction` (owner may be an internal `User` OR a `Vendor`; sets `userModifiedAt`) + transactional `AuditEntry` |
| `PATCH /api/readiness/items/:code/archive` | `admin` | `{ isArchived: boolean }` — archive/unarchive checklist item (excluded from compliance score rollups) + transactional `AuditEntry` |
| `GET /api/dashboard/overview` | All | Executive Dashboard payload across non-archived records: KPI counters, `Building × System` Progress Matrix, open/overdue/`conflict_review` obstacles by severity & vendor, room smart-readiness summary (excluding `unknown` from negative gaps), 30-day license/deadline alerts, and Digital Readiness section scores |
| `GET /api/reports/:reportType/data` | All | Structured JSON payload for **deliberate client-side print-ready `A4 PDF` rendering via `@media print` (`print.css`)** using browser print/save (NOT an API-generated binary PDF) across all 6 official report types (`daily-handover`, `obstacles`, `final-handover`, `spaces-survey`, `mohesr-equipment`, `mohesr-readiness`). **`final-handover` reads strictly from the frozen `HandoverApprovalSnapshot`**, never from live mutable data. Writes an `AuditEntry` (`entityType: 'report'`). |
| `GET /api/reports/:reportType/excel` | All | Streams `.xlsx` generated via `ExcelJS` (`#04143B` navy header fill + bold white Cairo text; 100% Arabic RTL on reports 1–4, bilingual MOHESR-faithful layout on reports 5–6 per Clarification 4; `final-handover` reads strictly from `HandoverApprovalSnapshot`). Writes an `AuditEntry` (`entityType: 'report'`). |
| `GET /api/audit` | All | Paginated Audit Timeline (`entityType`, `entityId`, `actorId`) covering mutations, logins, file downloads, and report exports |
| `GET /api/notifications` / `PATCH /api/notifications/:id/read` | All | List & mark-read user notifications generated by the server-side scheduler & sync engine (48h deadlines, overdue obstacles, awaiting re-test, sync conflicts, conflict-review requests, 30-day license expiries, 80% storage quota alerts) |
