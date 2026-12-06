# Phase 0 Technical Research: MNU Low-Current Systems & Digital Transformation Platform

**Feature**: `001-mnu-low-current-platform`  
**Date**: 2026-12-06  
**Status**: Complete — 0 unresolved `NEEDS CLARIFICATION` items

---

## 1. Monorepo Architecture & Shared Contract Strategy

- **Decision**: Use native **npm workspaces** (`["shared", "server", "client"]`) orchestrated by a single root `package.json`, with `shared` compiled/referenced cleanly by both `server` (Node.js/Express) and `client` (React 19/Vite), and `concurrently` running root `npm run dev`.
- **Rationale**:
  - Satisfies Constitution Principle III (`npm run dev`, `npm run build`, `npm run build:client`, `npm run build:server`, `npm run start:server`, `npm run seed`, `npm run typecheck`, `npm test` from root) with zero external monorepo daemon overhead.
  - Centralizing canonical enums (the `DESIGN.md` Section 9 status matrices including 9.1b room attributes, 17 space types, 22 room-survey attribute keys, 8 MOHESR equipment categories, 20 readiness sub-table codes, 3 internal roles) and `Zod` schemas in `shared/` guarantees that client forms, Express request middleware, Mongoose persistence, and dashboard summary matrices never drift.
- **Alternatives considered**:
  - *Separate standalone `client` and `server` repos/packages without `shared/`*: Rejected because duplicating 153 checklist metadata structures, 22 room attributes, and status matrices across frontend and backend causes silent validation and aggregation drift.
  - *Turborepo / Nx*: Rejected as unnecessary tooling complexity (YAGNI) for a 3-workspace stack.

---

## 2. Database Engine, ODM, Indexing & Transactional Audit (`MongoDB` + `Mongoose`)

- **Decision**: Use **MongoDB 7+** (replica-set enabled for multi-document ACID transactions, or transactional outbox fallback if running on a single-node dev instance) with **Mongoose 8+** in strict TypeScript schema mode (`strict: true`, `strictQuery: true`).
- **Rationale**:
  - Spaces always load and filter alongside their 22 standardized smart/low-current attributes; embedding a strongly-typed 22-key map inside `Space` avoids 22-way relational joins while still permitting indexed queries on key states (e.g., `attributes.electronicDoors.state === 'installed_inactive'` for Building G).
  - Engineered unique database indexes on `InspectionRecord.clientOperationId` (unique), `Obstacle.clientOperationId` (unique, sparse), `StoredFile.fileId` (unique UUID/ULID), `StoredFile.clientPhotoId` (unique, sparse), and `EquipmentItem.seedKey` (unique), paired with compound indexes on `(isArchived, buildingId, systemId, status)` and `(handoverPointId, status)`, guarantee sub-50ms dashboard rollups and race-free idempotency.
  - **Transactional Audit Integrity**: Every state-changing mutation and its corresponding `AuditEntry` MUST execute inside a single MongoDB session/transaction (`session.withTransaction(...)`), or an equivalent transactional outbox rule where standalone MongoDB is detected in local dev, so no mutation can commit without its audit record. Logins, authenticated file downloads, and report exports also write `AuditEntry` records.
- **Alternatives considered**:
  - *Storing room attributes as unstructured JSON blobs*: Rejected because strict `Zod` + Mongoose sub-schemas are required to enforce the 5 canonical activation states (`operating`, `installed_inactive`, `manual_only`, `not_installed`, `unknown`) and exclude `unknown` from negative gap rollups.

---

## 3. Authentication, Internal RBAC, File Hardening & Logout Hygiene

- **Decision**:
  - **One Auth Mechanism (Bearer JWT Only)**: Authenticate internal MNU staff (`admin`, `inspector`, `executive`) using `bcrypt` password hashing and signed `JWT` access tokens carried exclusively via `Authorization: Bearer <jwt>`. Cookie-based session auth (`mnu_token`) is explicitly **removed** to eliminate CSRF and dual-mechanism ambiguity across Vercel ↔ Railway origins.
  - **Per-Request Active Check & Rate Limiting**: `requireAuth` MUST re-verify `user.isActive === true` against MongoDB on every authenticated request so deactivated accounts are revoked immediately. `POST /api/auth/login` MUST enforce IP + identifier rate limiting via `express-rate-limit`.
  - **Demo Account Gate & Forced Password Change**: Seeded demo accounts (`admin`, `inspector`, `executive`) are created ONLY when `SEED_DEMO_USERS=true` (which MUST default to `false` in production `.railway/railway.ts`), and carry `mustChangePassword: true` forcing a password change on first login.
  - **Shared-Tablet Logout Wipe**: Calling logout on the client MUST immediately wipe the Dexie IndexedDB database (`assignedPointsCache`, `offlineInspectionQueue`, `offlinePhotoBlobs`), discard all cached photo blobs, and remove the stored Bearer JWT token.
  - **Users Directory Privacy & No Avatars**: `GET /api/users` is strictly `admin`-only (returning explicit `UserDTO`); non-admins use `GET /api/users/directory` returning only `{ id, fullNameAr, role }`. Avatar uploads (`StoredFile.category: 'avatar'`, `User.avatarUrl`) are removed — initials only.
  - **Protected File Access Hardening**:
    - Every `StoredFile` receives an unguessable UUIDv4 or ULID `fileId` (Mongo `_id` is never exposed in download URLs).
    - Uploads are validated via **magic-byte content sniffing** (beyond client MIME header and extension) plus size limits (`25 MB` documents/plans, `10 MB` photos) and path-traversal sanitization.
    - **Chosen SVG Security Rule**: Uploaded `SVG` floor plans are served strictly with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` (never inline executable HTML/SVG rendering on the API origin), while inline interactive map rendering converts/rasterizes or loads via non-executing `<img src={blobUrl}>` fetched with Bearer auth.
    - Every `GET /api/files/:fileId` verifies caller authentication, active status, and **per-entity authorization** (confirming the caller is authorized to view the file's linked `FloorPlan`, `EngineeringDocument`, `InspectionRecord`, or `Obstacle`, and rejecting archived-only entities for non-admins), and appends an `AuditEntry` (`entityType: 'file_download'`).
- **Alternatives considered**:
  - *Dual Bearer + `httpOnly` cookie auth*: Rejected due to iOS Safari third-party `SameSite` breakage on cross-domain Vercel ↔ Railway setups and unnecessary CSRF attack surface.
  - *Serving `/uploads` via `express.static`*: Strictly rejected per Constitution Principle IV (`FR-001`, `FR-011`, `SC-007`).

---

## 4. Automated MNU Reference-Data Normalizer & Safe Seed Pipeline

### 4.1 Seed Provenance & User-Edit Preservation Rule
- Every seeded collection carries `seededFromSource: boolean` and `userModifiedAt: Date | null`.
- **First-run seeding**: Full idempotent upsert by deterministic natural key (`building.code`, `space.{buildingId, code}`, `equipment.seedKey`, `readinessItem.code`, `handoverPoint.code`).
- **Re-run protection**: Before updating any existing record, the seeder checks `userModifiedAt`. Records with `userModifiedAt !== null` (modified by a user after first seed) are **NEVER overwritten**; the seeder leaves them untouched and counts them as `skipped_user_modified` in its summary output.
- **Duplicate Archive Exclusion**: `reference-data/duplicates-archive/` is unconditionally skipped.

### 4.2 Enumerated Seeded Space Counts (Exact Formula)
- **Canonical Survey Workbook Spaces (`5` files)**:
  `47` (Building A) `+ 23` (Building C) `+ 2` (Building D: `D111`, `D112`) `+ 55` (Building E) `+ 65` (Building F) `+ 41` (Building G) `= 233` workbook spaces.
- **Enumerated Operational Spaces (`8` spaces across `Main Data Center` and `Building B`)**:
  - `Main Data Center` (**3** spaces): `DC-01` (`غرفة السيرفرات الرئيسية` — `data_center_room`), `DC-02` (`غرفة التحكم والمراقبة NOC/SOC` — `noc_soc_room`), `DC-03` (`غرفة الطاقة والـ UPS` — `mdf_idf_room`).
  - `Building B — Humanities` (**5** spaces, hosting the 11 Humanities CCTV/ACS batches): `B001` (`المدخل الرئيسي وبوابات الدخول` — `office`), `B002` (`غرفة التوزيع الرئيسية MDF — علوم إنسانية` — `mdf_idf_room`), `B003` (`مدرج 1 — علوم إنسانية` — `lecture_hall`), `B101` (`ممر القاعات ومنطقة التحكم بالأبواب` — `classroom`), `B102` (`غرفة مراقبة الكاميرات والأمن` — `control_room`).
- **Exact Total Seeded Spaces**: **`233 + 3 + 5 = 241`** spaces across all 8 campus buildings (+ `OUTDOOR` perimeter zone).
- **Building F `nameAr` Fallback**: Because `building-F-dentistry.xlsx` omits the room-name column, `Space.nameAr` falls back deterministically to `"${code} — ${spaceTypeLabelAr}"` (e.g., `F205 — عيادة`).

### 4.3 Complete 22-Attribute Raw-Value Mapping Table (All 5 Building Workbooks)

Every distinct raw cell value audited across all 5 canonical workbooks (`building-A`, `C-D`, `E`, `F`, `G`) maps deterministically as follows. **Universal Rules**:
1. **Empty / Blank Cell** → `state: 'unknown'` (`غير معروف`, neutral badge, **EXCLUDED** from negative gap rollups such as "rooms lacking Wi-Fi").
2. **Plain `لا` (or typo `للا`)** → `state: 'not_installed'`.
3. **Plain `نعم`** → `state: 'operating'`.
4. **`نعم (...)`** → `state: 'operating'` with parenthetical text trimmed (closing any unclosed parenthesis like `نعم (نظام لاسلكي`) and preserved in `specNote` — **except** `نعم( لم يتم الإختبار)` on `liveStreaming`, which maps to `installed_inactive` with `specNote: 'لم يتم الاختبار'`.
5. **Size-vs-Count Rule**: On `interactiveScreen`, `سمارت 86` and `نعم 86 بوصة` mean **ONE** screen of size 86 inches (`{ state: 'operating', quantity: 1, sizeInches: 86 }`); `نعم (40 شاشه محاكاه)` means **40** screens (`{ state: 'operating', quantity: 40, specNote: 'شاشة محاكاة' }`).

| # | Attribute Key (`shared`) | Source Header(s) | Distinct Raw Values Observed Across All 5 Workbooks | Canonical Normalization (`state`, `quantity`, `sizeInches`, `specNote`) |
|---|---|---|---|---|
| 1 | `interactiveScreen` | `شاشة تفاعلية` | `نعم`, `لا`, `سمارت 86`, `نعم 86 بوصة`, `نعم (40 شاشه محاكاه)` | `نعم`→`operating (qty:1)`; `سمارت 86` / `نعم 86 بوصة`→`operating (qty:1, sizeInches:86)`; `نعم (40 شاشه محاكاه)`→`operating (qty:40, specNote:'شاشة محاكاة')`; `لا`→`not_installed`; blank→`unknown` |
| 2 | `projector` | `داتاشو` / `داتا شو` (+ Bldg F split `F:داتاشو` + `G:بروجكتور`) | `نعم`, `لا`, `حائطي`, Bldg F pairs `نعم\|نعم`, `نعم\|لا`, `لا\|نعم`, `لا\|لا` | Any `نعم` in merged pair→`operating` (note which of datashow/projector); `حائطي`→`operating (specNote:'حائطي')`; both `لا`→`not_installed`; blank→`unknown` |
| 3 | `camera` | `كاميرا` | `نعم`, `لا` | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 4 | `soundSystem` | `نظام صوت` | `نعم`, `لا` *(shifted row had `لا (يدوية)` → caught by shift detector)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 5 | `motorizedCurtains` | `ستائر كهربائية` | `نعم`, `لا`, `لا (يدوية)` | `نعم`→`operating`; `لا (يدوية)`→`manual_only (specNote:'يدوية')`; `لا`→`not_installed`; blank→`unknown` |
| 6 | `automatedAttendance` | `نظام غياب آلي` | `لا`, `يدوي`, `لا (يدوي)` *(shifted row had `لا (مقفل عادي)` → caught by shift detector)* | `يدوي` / `لا (يدوي)`→`manual_only (specNote:'يدوي')`; `لا`→`not_installed`; blank→`unknown` |
| 7 | `electronicDoors` | `أبواب إلكترونية` | `نعم (بطاقة)`, `غير مفعله` / `غير مفعلة`, `لا (مقفل عادي)`, `لا` *(shifted row had `جهاز لينوفو صفري` → caught by shift detector)* | `نعم (بطاقة)`→`operating (specNote:'بطاقة')`; `غير مفعله`/`غير مفعلة`→`installed_inactive (specNote:'غير مفعلة')`; `لا (مقفل عادي)`→`manual_only (specNote:'مقفل عادي')`; `لا`→`not_installed`; blank→`unknown` |
| 8 | `lecturerLabComputers` | `كمبيوتر المحاضر` | `نعم`, `لا`, `للا`, `نعم (All-in-One)`, `نعم (Thin Client)`, `جهاز لينوفو صفري`, `41 جهاز صفري`, `جهاز i5`/`I5`/`i7`, `1 I5`, `2 I5`, `1 thin client`, `1 I5 + 1 thin client`, `1 I7 + 1 I5`, `2 I7 + 1 I5`, `جهاز i7 + جهاز i5`, `جهاز i5 + عدد 4 اجهزه i7`, `عدد 2/3/29/31 جهاز i5/i7`, `43/48 جهاز I7 + جهاز صفري`, `نعم (1/2/4 كمبيوتر ...)` | Parsed via **Peripherals Extraction Grammar** (§4.4) into `operating` + exact `quantity` + `specNote`; `لا`/`للا`→`not_installed`; blank→`unknown` |
| 9 | `rackUnit` | `وحدة راك` | `نعم`, `لا`, *(1 empty)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 10 | `tvDisplay` | `شاشة تليفزيون` | `نعم`, `لا`, *(2 empty)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 11 | `wifi` | `واي فاي` | `نعم`, `لا`, `Orange`, `نعم ( راوتر هوائي )` | `نعم`→`operating`; `Orange`→`operating (specNote:'Orange')`; `نعم ( راوتر هوائي )`→`operating (specNote:'راوتر هوائي')`; `لا`→`not_installed`; blank→`unknown` *(excluded from Wi-Fi gap rollup)* |
| 12 | `smartBoard` | `Smart Board` | `نعم`, `لا` | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 13 | `centralControlPlatform` | `منصة تحكم مركزية` | `لا` | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 14 | `liveStreaming` | `إمكانية البث المباشر` | `نعم`, `لا`, `نعم (Zoom/Teams)`, `نعم( لم يتم الإختبار)` | `نعم`→`operating`; `نعم (Zoom/Teams)`→`operating (specNote:'Zoom/Teams')`; `نعم( لم يتم الإختبار)`→`installed_inactive (specNote:'لم يتم الاختبار')`; `لا`→`not_installed`; blank→`unknown` |
| 15 | `wiredWirelessCharger` | `شاحن سلكى /لاسلكي` | `نعم`, `لا`, `نعم (نظام لاسلكي`, *(25 empty in C-D)* | `نعم`→`operating`; `نعم (نظام لاسلكي`→`operating (specNote:'نظام لاسلكي')`; `لا`→`not_installed`; blank→`unknown` |
| 16 | `lectureCapture` | `نظام تسجيل المحاضرات` | `نعم`, `لا`, *(25 empty in C-D)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 17 | `barcodeReader` | `قارئ باركود` | `لا`, *(25 empty in C-D)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 18 | `studentInteractivePlatform` | `منصة تفاعلية للطلاب` | `لا`, *(25 empty in C-D)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 19 | `cloudDigitalWhiteboard` | `سبورة رقمية سحابية` | `نعم`, `لا`, *(25 empty in C-D)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 20 | `energyManagement` | `نظام إدارة الطاقة` | `لا`, *(25 empty in C-D)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 21 | `camera360` | `كاميرا 360 درجة` | `لا`, *(26 empty)* | `نعم`→`operating`; `لا`→`not_installed`; blank→`unknown` |
| 22 | `additionalNotes` | `ملاحظات` | `يوجد طابعة اسود`, `يوجد طابعة اسود + طابعة الوان`, `يوجد ماكينة تصوير اسود`, `يوجد 3 ماكينة تصوير اسود + 2اسكنر تصحيح الكتروني +سبورة كبيره`, `يوجد سبورة كبيره`, *(212 empty)* | Non-empty→`operating` + raw note in `specNote` + structured counts extracted via §4.4 grammar; blank→`unknown` |

### 4.4 General Column-Shift Detection, Row-Shape Validation & Peripherals Grammar
- **General Column-Shift Detection (No Hardcoded Row Fixes)**:
  - Each column defines an exclusive vocabulary signature (e.g., `motorizedCurtains` owns `/يدوي[ةه]/`; `electronicDoors` owns `/مقفل عادي|بطاقة|غير مفعل[ةه]/`; `lecturerLabComputers` owns `/جهاز|كمبيوتر|صفري|thin client|all-in-one|\bi[357]\b/i`).
  - A row is detected as **column-shifted** whenever any attribute cell contains a token from an adjacent column's exclusive vocabulary (for example, `لا (يدوية)` appearing in `soundSystem`, `لا (مقفل عادي)` in `automatedAttendance`, or `جهاز لينوفو صفري` in `electronicDoors`).
  - **Row-Shape Validation & Canonical `A218` Seed Override**: Both seed and Excel import (`POST /api/spaces/import-excel`) validate every row's column alignment and vocabulary. On user-uploaded workbooks (`POST /api/spaces/import-excel`), when a shift or invalid cell shape is detected, the importer **reports the exact row number and cause in Arabic** in `rowErrors[]` (e.g., `الصف 35 (A218): إزاحة في الأعمدة — قيمة "لا (يدوية)" في عمود نظام الصوت تخص عمود الستائر الكهربائية؛ تم تخطي الصف لتجنب تداخل البيانات`) and **skips the row** rather than silently misaligning attributes. For initial canonical seeding of `building-A-pharmacy-business.xlsx`, `parse-buildings-xlsx.ts` applies an **explicit verified canonical seed override for `building-A-pharmacy-business.xlsx` Row 35 (`A218`)** (realigning its verified 1-column left shift from Column `I` onward and logging a structured seed shift-override warning) so all **`47` Building A rooms (`47 + 23 + 2 + 55 + 65 + 41 = 233 + 3 + 5 = 241` total seeded spaces)** reconcile cleanly with `SC-001` without ever silently shifting arbitrary rows.
- **Peripherals Extraction Grammar (`lecturerLabComputers` & Column `AA` `additionalNotes`)**:
  - Normalize Unicode (`NFKC`), Arabic digits (`٠-٩` → `0-9`), and whitespace, then split compound clauses on `+` or `و`:
    1. **Counted PCs**: `/(?:عدد\s*)?(\d+)\s*(?:جهاز|اجهزه|أجهزة|كمبيوتر)?\s*(i[357]|all[- ]?in[- ]?one)/i` → adds `N` to PC count.
    2. **Bare single PC**: `/^(?:نعم\s*\(?\s*)?(?:جهاز|كمبيوتر)\s*(i[357]|all[- ]?in[- ]?one)?/i` (when no leading count) → adds `1` to PC count.
    3. **Zero / Thin Clients**: `/(?:عدد\s*)?(\d+)?\s*(?:جهاز|كمبيوتر)?\s*(?:لينوفو\s*)?(?:صفري|thin\s*client|zero\s*client)/i` → adds `N || 1` to `zeroThinClientCount`.
    4. **`labPcCount` vs `officePcCount` Separation**: If `Space.spaceType ∈ {'computer_lab', 'simulation_lab', 'lab'}` → parsed workstation PCs populate `peripheralsSummary.labPcCount` (with `officePcCount = 0`); for all other space types (`office`, `classroom`, `lecture_hall`, `control_room`, `clinic`, etc.) → parsed PCs populate `peripheralsSummary.officePcCount` (with `labPcCount = 0`).
    5. **Printers / Copiers / Scanners (Column `AA`, e.g., Building C-D)**:
       - B&W printer: `/(\d+)?\s*طابع[ةه]\s*اسود/` → `printerBwCount += N || 1`
       - Color printer: `/(\d+)?\s*طابع[ةه]\s*الوان/` → `printerColorCount += N || 1`
       - Copier: `/(\d+)?\s*ماكين[ةه]\s*تصوير/` → `copierCount += N || 1`
       - Electronic grading scanner: `/(\d+)?\s*(?:اسكنر|سكانر)(?:\s*تصحيح\s*الكتروني)?/` → `scannerCount += N || 1`
- **Additional Workbook Normalization Rules**:
  - `building-G-medicine.xlsx`: carry forward merged floor cells in Column `A`; normalize `فاعه` → `قاعة`; all 41 rows have Col `L` = `غير مفعله` → `installed_inactive`.
  - `building-E-health-sciences.xlsx`: normalize `كترول` → `كنترول`, `للا` → `لا`, `نعم( لم يتم الإختبار)` → `installed_inactive`.
  - `building-F-dentistry.xlsx`: omitted room-name column (`nameAr` fallback `"${code} — ${spaceTypeLabelAr}"`); merge split `F:داتاشو` + `G:بروجكتور`; parse `48م`/`8م` as `areaSqm` vs `32 طالب`/`180 طالب` as `studentCapacity`.
  - `building-C-D-nursing.xlsx`: route `C*` to Building C (`23` rows) and `D*` to Building D (`2` rows); infer `library` on `C 207`.

### 4.5 MOHESR Equipment Seed Integrity & Complete 33-Row Section B Mapping (`equipment-status-inventory-v2.xlsx`)
- **Unicode Normalization**: Apply `String.prototype.normalize('NFKC')` before all string matching (rows 38–48 contain Arabic Presentation Forms such as `ﻣﺑﻧﻰ ﻋﻠﻭﻡ ﺍﻧﺳﺎﻧﻳﻪ`).
- **Section A Placeholder & Vendor Guard (`Rows 5–11`)**:
  - Placeholder responsible-party text `'اسم الجهة او المقاول'` (Row 5 Col `G`) MUST be treated as EMPTY (`responsibleVendorId = null`).
  - A vendor name appearing inside a `Description` field (such as `'WE'` in Row 5 Col `C`) MUST NEVER auto-create a `Vendor` record.
  - Canonical `DcReadinessItem.status` mapping: `'Connected'` / `'Installed'` → `operating`; `'Partially Installed'` → `partially_operating`; `'Not Installed'` / blank → `not_delivered`. `hasIssue` is `true` iff `status ∈ {not_delivered, delivered_not_installed, partially_operating}` or `notesFlagBlocker === true`.
- **Section B Deterministic `seedKey` & Row-Shape Validation (`Rows 16–48`)**:
  - **`seedKey` formula**: `"${buildingCode}:${normalizedDescriptionSlug}:r${sourceRowNumber}"` (ASCII lowercase kebab slug of normalized description + exact Excel row number, e.g. `DC:rack-42u:r16`, `B:dome-2mp-ip-qnv-6072r1:r38`).
  - **Loud Row-Shape Validation**: Every imported row MUST have a non-empty description, a positive integer `quantity >= 1`, and a `status` cell belonging to the known status vocabulary (`Delivered`, `Not delivered`, `Delivered but not installed`, `Delivered but not approved`, `Partially Operating`, `Operating`, `يعمل`, etc.). Any row violating shape validation **fails loudly** with its exact row number and Arabic error message instead of silently defaulting.
  - **Date & Status Normalization**: Excel serial `44727` → `2022-06-15`; `'00-00-2026'` → `null` (raw text preserved in `rawExpectedDateNote`); all 33 raw `'Delivered'` rows map 1-to-1 to stored `status = 'delivered_not_approved'` (`سُلّم ولم يُعتمد`).
  - **Column-Letter Addressing & Row-Keyed Category Lookup**: Read cells strictly by worksheet column coordinate (`row.getCell('B')`, `'C'`, `'D'`, ...) rather than sparse cell-array position — because rows 45–48 omit empty `<c r="A45..A48">` XML elements (per `reference-data/README.md` §2.2), which would shift columns left by 1 in a naive sparse-array reader — and key the 33-row `MohesrEquipmentCategory` lookup by source Excel row number (`16..48`) / normalized slug so raw source spelling variants (such as Row 46 `'وحدة تحكم نسع حتي ٢ قارئ قابله للربط على واحدة التحكم الرئيسية'`) map deterministically to `av_security`.
  - **Source `'Data Center'` Label Rule**: Column `B` (`Data Center` vs `مبنى علوم انسانيه`) identifies the **Building** (`DC` vs `B`), NEVER the MOHESR Category (`Data Center` is not one of the 8 MOHESR Summary categories).

#### Explicit Row-by-Row MOHESR Category Assignment (All 33 Section B Rows)

| Excel Row | Source Col B → `Building` | NFKC Description | Qty | Linked `SystemCategory` | Assigned `MohesrEquipmentCategory` (1 of 8) | Deterministic `seedKey` |
|---|---|---|---|---|---|---|
| R16 | `Data Center` → `DC` | `Rack 42U` | 10 | `RACKS` | `passive_infrastructure` (`Passive Infrastructure`) | `DC:rack-42u:r16` |
| R17 | `Data Center` → `DC` | `Router AR6280` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:router-ar6280:r17` |
| R18 | `Data Center` → `DC` | `DMZ S5731-S24T4X` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:dmz-s5731-s24t4x:r18` |
| R19 | `Data Center` → `DC` | `WLC-S WLAN AirEngine 9700-M1` | 2 | `WIFI` | `active_equipment` (`Active Equipment`) | `DC:wlc-s-wlan-airengine-9700-m1:r19` |
| R20 | `Data Center` → `DC` | `Fusion SW-S-D S6730-H48X6C` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:fusion-sw-s-d-s6730-h48x6c:r20` |
| R21 | `Data Center` → `DC` | `Core -Data Standby S12700E-4` | 4 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:core-data-standby-s12700e-4:r21` |
| R22 | `Data Center` → `DC` | `Fusion SW-LC S6730-H48X6C` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:fusion-sw-lc-s6730-h48x6c:r22` |
| R23 | `Data Center` → `DC` | `Spine-Data-LC CE8850-64CQ-EI` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:spine-data-lc-ce8850-64cq-ei:r23` |
| R24 | `Data Center` → `DC` | `Palo Alto PAN-PA-5450-AC-SYS` | 2 | `SECURITY_APPLIANCES` | `active_equipment` (`Active Equipment`) | `DC:palo-alto-pan-pa-5450-ac-sys:r24` |
| R25 | `Data Center` → `DC` | `Copper Leaf SW-M` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:copper-leaf-sw-m:r25` |
| R26 | `Data Center` → `DC` | `Fiber Leaf SW-M` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:fiber-leaf-sw-m:r26` |
| R27 | `Data Center` → `DC` | `iMaster NCE-Campus-1` | 3 | `NETWORK_DC` | `active_equipment` (`Active Equipment`) | `DC:imaster-nce-campus-1:r27` |
| R28 | `Data Center` → `DC` | `iMaster NCE-Campus inshight-1` | 1 | `NETWORK_DC` | `active_equipment` (`Active Equipment`) | `DC:imaster-nce-campus-inshight-1:r28` |
| R29 | `Data Center` → `DC` | `iMaster NCE-Fabric-2` | 3 | `NETWORK_DC` | `active_equipment` (`Active Equipment`) | `DC:imaster-nce-fabric-2:r29` |
| R30 | `Data Center` → `DC` | `iMaster NCE-Fabric inshight-2` | 1 | `NETWORK_DC` | `active_equipment` (`Active Equipment`) | `DC:imaster-nce-fabric-inshight-2:r30` |
| R31 | `Data Center` → `DC` | `F-SW ToR S5248` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:f-sw-tor-s5248:r31` |
| R32 | `Data Center` → `DC` | `F-SW ToR S4128F` | 2 | `SWITCHES` | `active_equipment` (`Active Equipment`) | `DC:f-sw-tor-s4128f:r32` |
| R33 | `Data Center` → `DC` | `Dell Server 570` | 5 | `SERVERS_STORAGE` | `active_equipment` (`Active Equipment`) | `DC:dell-server-570:r33` |
| R34 | `Data Center` → `DC` | `Dell Server 560` | 3 | `SERVERS_STORAGE` | `active_equipment` (`Active Equipment`) | `DC:dell-server-560:r34` |
| R35 | `Data Center` → `DC` | `Dell Server 740` | 1 | `SERVERS_STORAGE` | `active_equipment` (`Active Equipment`) | `DC:dell-server-740:r35` |
| R36 | `Data Center` → `DC` | `Dell Server DD6400` | 1 | `SERVERS_STORAGE` | `active_equipment` (`Active Equipment`) | `DC:dell-server-dd6400:r36` |
| R37 | `Data Center` → `DC` | `Disk enclosure ES40 SHELF 12G 15X8TB SAS Field DD6400` | 2 | `SERVERS_STORAGE` | `active_equipment` (`Active Equipment`) | `DC:disk-enclosure-es40-shelf-12g-15x8tb-sas-field-dd6400:r37` |
| R38 | `مبنى علوم انسانيه` → `B` | `(Dome) 2MP دووم داخلية ثابتة (IP) كاميرا QNV-6072R1` | 51 | `CCTV` | `av_security` (`AV & Security`) | `B:dome-2mp-ip-qnv-6072r1:r38` |
| R39 | `مبنى علوم انسانيه` → `B` | `(Bullet) 2MP داخلية ثابتة (IP) كاميرا QNO-6072R1` | 13 | `CCTV` | `av_security` (`AV & Security`) | `B:bullet-2mp-ip-qno-6072r1:r39` |
| R40 | `مبنى علوم انسانيه` → `B` | `PTZ 2MP متحركة (IP) كاميرا XNP-6371RH` | 2 | `CCTV` | `av_security` (`AV & Security`) | `B:ptz-2mp-ip-xnp-6371rh:r40` |
| R41 | `مبنى علوم انسانيه` → `B` | `وحدة قارىء "MHz DESFire® EV2` | 58 | `ACS` | `av_security` (`AV & Security`) | `B:mhz-desfire-ev2-reader:r41` |
| R42 | `مبنى علوم انسانيه` → `B` | `قفل مغناطيسى Magnetic Lock` | 74 | `ACS` | `av_security` (`AV & Security`) | `B:magnetic-lock:r42` |
| R43 | `مبنى علوم انسانيه` → `B` | `زر طلب الخروج Push Button` | 58 | `ACS` | `av_security` (`AV & Security`) | `B:push-button:r43` |
| R44 | `مبنى علوم انسانيه` → `B` | `حساس باب` | 74 | `ACS` | `av_security` (`AV & Security`) | `B:door-sensor:r44` |
| R45 | `مبنى علوم انسانيه` → `B` | `IP-Access Control` | 9 | `ACS` | `av_security` (`AV & Security`) | `B:ip-access-control:r45` |
| R46 | `مبنى علوم انسانيه` → `B` | `وحدة تحكم تسع حتي ٢ قارئ قابله للربط على وحدة التحكم الرئيسية` | 30 | `ACS` | `av_security` (`AV & Security`) | `B:acs-2-reader-controller:r46` |
| R47 | `مبنى علوم انسانيه` → `B` | `وحدة تحكم اضافيه لربط حساسات الباب سعه ٨ مدخل و ٨ مخرج` | 1 | `ACS` | `av_security` (`AV & Security`) | `B:acs-8in-8out-io-controller:r47` |
| R48 | `مبنى علوم انسانيه` → `B` | `مخرج كابل اكسس` | 1 | `CABLING_DUCTS` | `passive_infrastructure` (`Passive Infrastructure`) | `B:access-cable-outlet:r48` |

*(Category distribution across the 33 seeded rows: `passive_infrastructure`: 2 rows [11 units], `active_equipment`: 21 rows [46 units], `av_security`: 10 rows [370 units]; all 33 rows mapped to `delivered_not_approved`.)*

### 4.6 Digital Readiness V2 Parsing Rules (`digital-readiness-checklist-v2.docx`)
- **Exact Sub-Table & Code Reconciliation**: There are **exactly 20 storage sub-tables** (`subTableIndex: 1..20`, merging `2.C` and `2.D` into single `subTableCode: '2.C_D'` at index 9) and **153 items** (explicitly including `N-03a` and `N-03b` so the N-series = 21 items: `18 + 13 + 4 + 8 + 4 + 15 + 6 + 15 + 15 + 5 + 3 + 5 + 5 + 3 + 5 + 2 + 5 + 10 + 4 + 8 = 153`).
- **Single `Response` Column Split Rule**:
  1. **Verdict vocabulary** (case-insensitive trimmed exact match): `Yes` / `نعم` → `response = 'yes'`; `Partially` / `جزئياً` → `response = 'partially'`; `No` / `None` / `لا` / `لا يوجد` → `response = 'no'`; `N/A` / `لا ينطبق` → `response = 'na'`. (`observedValueText = ''` unless accompanied by extra metric text).
  2. **Placeholder / Blank / Pending**: Strings matching `/^_+$/` (e.g., `'____________________'`) or empty string → `response = 'unanswered'`, `observedValueText = ''`. Literal `'pending'` (observed on `SR-06`, `SR-07`) → `response = 'unanswered'`, `observedValueText = 'pending'`.
  3. **Numeric / Percentage / Descriptive Metrics**: Values such as `'454'`, `'70%'`, `'8 Engineers'`, `'200 Mbps'`, `'Indoor : 643'`, `'Printers :18Copier :39Scanner:5'`, `'PUE ≤ 1.5'` → stored in `observedValueText` with `response = 'unanswered'` (unless a verdict keyword is also explicitly present in the cell).
- **Curated `promptAr` Seed File**: Verified directly against `digital-readiness-checklist-v2.docx`: `0` of the 153 prompts contain Arabic text. Therefore `ReadinessItem.promptAr` MUST be authored **ONCE** as a human-reviewed static seed data file (`server/src/seed/data/readiness-prompts-ar.json` keyed by `code`, containing all 153 items — a Phase 2 deliverable in `plan.md`). Machine-invented or runtime-translated prompts are strictly forbidden.

---

## 5. Offline-First Field Inspection & Re-Test Engine (`Dexie.js` + `vite-plugin-pwa`)

- **Decision**: Pair **`vite-plugin-pwa`** (Workbox app-shell + Cairo font + static asset caching) with **`Dexie.js`** (IndexedDB) on the client, chunked photo upload (`POST /api/inspections/photos`), and a capped batch endpoint `POST /api/inspections/sync` (max **50 operations per batch**, drained sequentially by the client).
- **Photo Sync Mechanism**:
  1. Each offline photo receives a client UUIDv4 `clientPhotoId` stored in Dexie `offlinePhotoBlobs` alongside its parent `clientOperationId`.
  2. Before or with each sync batch, the client uploads queued photos in separate chunked requests carrying `(clientPhotoId, clientOperationId)` to `POST /api/inspections/photos`.
  3. Each queued inspection/re-test references its photos by `clientPhotoIds[]`.
  4. **Server Gate**: A `blocked` inspection MUST NOT be committed as complete until **all** its referenced `clientPhotoIds[]` are received on the server; if any photo is missing, the operation returns `outcome: "awaiting_photos"` without mutating `HandoverPoint` or creating an `Obstacle`.
  5. **Orphan Cleanup**: Pre-uploaded photos carry `isOrphanCandidate: true` until bound to a committed `InspectionRecord`/`Obstacle`; any photo still unreferenced after **24 hours** is deleted from `UPLOAD_DIR` and `stored_files` by the server-side scheduled sweep.
- **Idempotency & Two-Way Revision Conflict Protection**:
  - Database-enforced unique indexes on `InspectionRecord.clientOperationId` and `Obstacle.clientOperationId` ensure a retried batch after a mid-transfer timeout re-applies nothing and returns `outcome: "duplicate_noop"`.
  - Every `HandoverPoint` carries a monotonically increasing `revision` integer; every sync operation carries `baseRevision`. Device `capturedAt` timestamps are **advisory metadata only** and NEVER decide ordering.
  - Conflict resolution rules:
    1. **Final-Handover Lock**: Target point belongs to an approved `HandoverPlan` → reject without mutation, log `AuditEntry`, return `outcome: "rejected_locked"`.
    2. **Offline `passed` vs active `blocked`**: Target point is currently `blocked` → preserve `blocked`, record attempt in `InspectionRecord` & `AuditEntry`, notify inspector + `admin`, return `outcome: "conflict_preserved_blocked"`.
    3. **Offline `blocked` vs already-`passed` (unlocked)**: Target point is already `passed` (`baseRevision < current revision`) → do NOT silently regress the point; create the `Obstacle` in `conflict_review` state, keep `HandoverPoint.status = 'passed'` pending review, notify `admin` + assigned inspector to confirm or discard, log `AuditEntry`, return `outcome: "conflict_review_created"`.
- **Offline Re-Tests**: Obstacle re-tests (`operationType: 'obstacle_retest'`, `targetObstacleId`, `clientOperationId`) flow through the same offline sync queue and enforce server-side authorization (obstacle's **assigned inspector or `admin` only**). Closing an obstacle sets `HandoverPoint.status = 'passed'` ONLY if zero other `open` / `in_progress` / `awaiting_retest` obstacles remain on that point.
- **iOS Safari Platform Reality**: iOS Safari has no Service Worker Background Sync and may evict web-app storage under pressure. Sync triggers automatically within 15s of connectivity restoration **while the app is open/foregrounded** (`online` + `visibilitychange` + focus listeners), paired with a visible Arabic pending-state banner («افتح التطبيق لإتمام المزامنة — لديك X عناصر بانتظار المزامنة»). Background completion on iOS is explicitly NOT promised.

---

## 6. Interactive Campus & Floor Plan Viewer (`pdfjs-dist` + `react-zoom-pan-pinch`)

- **Decision**: Render image floor plans (`PNG`, `JPG`, `WebP`; `SVG` fetched via authenticated Blob into non-executing `<img>`) and `PDF` floor plans via **`pdfjs-dist`** onto a high-DPI `<canvas>` inside **`react-zoom-pan-pinch`**.
- **Marker Anchoring & PDF Page Normalization**:
  - The interactive marker overlay layer (rooms `Space.mapPosition`, equipment `EquipmentItem.mapPosition`, and handover points `HandoverPoint.mapMarker`) MUST be mounted **INSIDE** the `TransformComponent` zoom/pan transformed layer so markers track 1:1 with zero drift during pan, wheel-zoom, or mobile pinch-zoom.
  - For multi-page `PDF` plans with mixed page sizes or page rotations (`0°/90°/180°/270°`), the viewer reads each page's normalized viewport (`page.getViewport({ scale, rotation })`) and stores/projects `(xPercent, yPercent)` **per `pageNumber` against that page's own normalized rendered dimensions**.
  - Percentage coordinates persist across drawing revisions (`v1` → `v2`, Clarification 3) alongside the "وضع ضبط المواقع" (`Verify / Nudge Markers`) drag mode for `admin` and `inspector`.

---

## 7. Dorak-Sibling RTL Styling, Charts & Official Report Generation

- **Decision**:
  - **Styling**: `Tailwind CSS v4` declaring exact `@theme` and `:root` tokens from `DESIGN.md` Section 4, `'Cairo'` font (`400–800`), `<html lang="ar" dir="rtl">`, logical CSS utilities only, `<BidiLtr>` wrapper, `<BrandLockup>` (`mnu-emblem.png` + empty zero-shift fallback), initials-only user avatar chips, and `DESIGN.md` Section 9 status matrices (including §9.1b `unknown` «غير معروف», §9.2 `conflict_review`, and §9.3 derived `license_expired` overlay).
  - **Charts**: `Recharts` with `DESIGN.md` Section 10.10 series palette and `<YAxis orientation="right" />`.
  - **Reports (`FR-023`, Clarification 4)**:
    - **Excel (`.xlsx`)**: Server-side `ExcelJS` (`#04143B` navy header fill + bold white Cairo font; RTL internal reports 1–4; bilingual MOHESR-faithful reports 5–6).
    - **Print-Ready `A4 PDF` (Deliberate Decision)**: Rendered client-side via `@media print` (`print.css`) from the authenticated `/api/reports/:reportType/data` JSON payload (browser print / Save as PDF) — NOT an API-generated binary PDF. Report #3 (Final Handover Certificate) reads strictly from `HandoverApprovalSnapshot`, never from live mutable data. Every `/data` and `/excel` export writes an `AuditEntry`.

---

## 8. Early Cloud Deployment, Scheduled Jobs & Evidence Storage Resilience

- **Vercel (`client/`)**: Root `vercel.json` (`npm run build:client`, `client/dist`, SPA rewrites). `VITE_API_URL` uses a single unambiguous convention: **origin + `/api` once** (e.g., `VITE_API_URL=/api` in local Vite dev proxy, `VITE_API_URL=https://<railway-api-domain>/api` in Vercel prod), while `api-client.ts` appends resource paths without `/api` (e.g., `/buildings`, `/inspections/sync`), guaranteeing `/api` appears **exactly once** everywhere.
- **Railway (`server/` + MongoDB + Uploads Volume + Scheduler)**:
  - Exclusively authored in `.railway/railway.ts` (`railway/iac` — zero `railway.json`/`railway.toml`), wiring `api` to `server/Dockerfile` with repo-root build context, explicit start command (`node server/dist/index.js`), MongoDB readiness ordering, `SEED_DEMO_USERS="false"`, `ALLOW_VERCEL_PREVIEWS="false"`, and `VERCEL_PROJECT_SLUG`.
  - **Strict CORS**: Explicit `CLIENT_URL` (plus `http://localhost:5173` in dev) and project-scoped Vercel preview regex anchored to `VERCEL_PROJECT_SLUG` ONLY when `ALLOW_VERCEL_PREVIEWS=true` (`false` in prod). Bare `*.vercel.app` matching is strictly forbidden.
  - **npm-Workspaces Multi-Stage Docker Hoisting**: `server/Dockerfile` installs dependencies at repository root (`npm ci`) so hoisted workspace packages (`shared`, `server`) resolve properly, builds `shared` + `server`, then prunes devDependencies cleanly (`npm prune --omit=dev`) before copying root `node_modules/`, `shared/dist`, `server/dist`, and `reference-data/` into the runner stage.
  - **Server-Side Scheduled-Jobs Component (`server/src/jobs/scheduler.ts`)**: Runs on a deterministic interval/cron inside the API service (or dedicated Railway cron worker) independent of user page visits to fire: (1) 48-hour obstacle deadline warnings, (2) automatic overdue obstacle flagging & alerts, (3) 30-day warranty/licence expiry alerts, (4) 24-hour orphan-photo sweep, and (5) `UPLOAD_DIR` 80%-full disk-quota alert.
  - **Evidence Storage Resilience (Dorak Rule)**:
    - *Volume Sizing Rationale*: Initial `4096 MB` (`4 GB`) Railway persistent volume at `/data/uploads` covers ~`2,000` compressed field photos (`~1 MB` avg = `2 GB`) + `~60` floor plans & As-Built CAD/PDF sets (`~15 MB` avg = `0.9 GB`) with `>25%` headroom for initial campus handover.
    - *Quota Alert*: Scheduled health check alerts `admin` when `UPLOAD_DIR` usage exceeds **80%**.
    - *Coordinated Backup & Restore Gate*: Scheduled daily backup archives **MongoDB dump + `UPLOAD_DIR` tarball together in one consistent backup unit** (the Dorak rule: records and evidence photos must never drift across backups), and a verified restore test into a staging instance is a mandatory launch gate.
    - *Growth Path*: When volume approaches sustained `>75%` or multi-replica API scaling is required, swap the `StorageProvider` adapter behind `StoredFile` from local `UPLOAD_DIR` to S3-compatible object storage (e.g., Railway Bucket / Cloudflare R2) using the same UUID/ULID `fileId` keys with zero client contract changes.

---

## 9. Testing & Viewport Verification Strategy

- **Unit & API Integration (`Vitest` + `Supertest` + `mongodb-memory-server`)**: Test `shared/` Zod schemas, seed/Excel normalizers (verifying `47+23+2+55+65+41 = 233` workbook rooms + `8` enumerated DC/B operational spaces = `241`, general column-shift detection, 22-attribute 5-state mapping incl. `unknown`, `33` equipment batches with row-by-row MOHESR categories & `NFKC`, `7` DC systems with placeholder guard & `hasIssue`, `153` readiness items across `20` sub-tables with authored `promptAr`, and `skipped_user_modified` re-seed protection), Bearer-only RBAC + `isActive` check + rate limiting, file hardening & SVG `attachment`/`nosniff`, transactional `AuditEntry`, multi-obstacle re-test closure, `HandoverApprovalSnapshot`, and `POST /api/inspections/sync` chunked photos + `awaiting_photos` + two-way `baseRevision` conflicts.
- **End-to-End & Mandatory Viewport Gate (`Playwright`)**: Assert `scrollWidth <= clientWidth`, single-row desktop nav at `1280px`, `>=44×44px` mobile targets, empty-slot emblem fallback, logout Dexie wipe, and offline sync across `1440×900`, `1280×800`, `390×844`, and `360×740`.
