# Phase 1 Data Model: MNU Low-Current Systems & Digital Transformation Platform

**Feature**: `001-mnu-low-current-platform`  
**Date**: 2026-12-06  
**Single Source of Truth**: Shared TypeScript + `Zod` definitions in `shared/src/` mirrored 1-to-1 by Mongoose schemas in `server/src/models/` and IndexedDB (`Dexie.js`) schemas in `client/src/offline/db.ts`.

---

## 1. Canonical Shared Enums (`shared/src/enums.ts`)

### 1.1 Internal User Roles (`UserRole`)
- `'admin'` — مدير النظام / مدير المشروع والتحول الرقمي
- `'inspector'` — مهندس الفحص والاستلام الميداني
- `'executive'` — القيادة الجامعية / رئيس الجامعة *(read-only)*  
*(External contractors/vendors NEVER appear in `UserRole`.)*

### 1.2 `DESIGN.md` Section 9 Canonical Status Matrices
1. **`InspectionStatus`** *(Section 9.1 — نتيجة فحص نقطة الاستلام)*:
   - `'passed'` (`ناجح`) · `'blocked'` (`معوق`) · `'not_testable'` (`غير قابل للفحص`) · `'pending'` (`لم يُفحص بعد`)
2. **`ObstacleStatus` & `ObstacleSeverity`** *(Section 9.2 — المعوقات وشدتها)*:
   - Status: `'open'` (`مفتوح`) · `'conflict_review'` (`قيد مراجعة التعارض` — created when an offline `blocked` arrives against an already-`passed` unlocked point; requires confirm-to-open or discard by `admin` or assigned inspector) · `'in_progress'` (`قيد الإصلاح`) · `'awaiting_retest'` (`بانتظار إعادة الفحص`) · `'closed'` (`مغلق`)
   - Computed / scheduler-flagged badge state: `'overdue'` (`متجاوز للموعد` when `status ∈ {'open', 'in_progress', 'awaiting_retest'} && targetDeadline < now`)
   - Severity: `'critical'` (`حرجة`) · `'high'` (`عالية`) · `'medium'` (`متوسطة`) · `'low'` (`منخفضة`)
3. **`EquipmentStatus`** *(Section 9.3 — حالة الأجهزة والمعدات — 5 stored operational states)*:
   - `'not_delivered'` (`لم يُسلّم`) · `'delivered_not_installed'` (`سُلّم ولم يُركّب`) · `'delivered_not_approved'` (`سُلّم ولم يُعتمد` — *1-to-1 target for raw `"Delivered"` Excel rows*) · `'partially_operating'` (`يعمل جزئياً`) · `'operating'` (`يعمل`)
   - **Derived Licence-Expiry Overlay (`isLicenseExpired`)**: `license_expired` (`ترخيص منتهٍ`, Section 9.3 danger-tint badge) is **DERIVED** at read/query time from `warrantyOrLicenseExpiry !== null && warrantyOrLicenseExpiry < today` — NEVER stored over `EquipmentItem.status`. The Category × Status Summary matrix aggregates the 5 stored operational statuses and displays expired licences as a separate overlay count.
4. **`ReadinessResponse`** *(Section 9.4 — بنود جاهزية التحول الرقمي)*:
   - `'yes'` (`متحقق`) · `'partially'` (`جزئياً`) · `'no'` (`غير متحقق`) · `'na'` (`لا ينطبق`) · `'unanswered'` (`بدون إجابة`)

### 1.3 Spatial, Room-Survey & MOHESR Domain Enums
- **`FloorLevel`**: `'basement'` (`البدروم`) · `'ground'` (`الأرضي`) · `'first'` (`الأول`) · `'second'` (`الثاني`) · `'third'` (`الثالث`) · `'fourth'` (`الرابع`) · `'roof'` (`السطح`)
- **`SpaceType` (17 canonical types)**:
  `'classroom'` (`قاعة دراسية`), `'lecture_hall'` (`مدرج`), `'lab'` (`معمل`), `'computer_lab'` (`معمل حاسب`), `'simulation_lab'` (`معمل محاكاة`), `'clinic'` (`عيادة`), `'xray_room'` (`غرفة أشعة`), `'sterilization_room'` (`غرفة تعقيم`), `'sterilization_lab'` (`معمل تعقيم`), `'virtual_pharmacy'` (`صيدلية افتراضية`), `'control_room'` (`كنترول`), `'meeting_room'` (`قاعة اجتماعات`), `'office'` (`مكتب`), `'library'` (`مكتبة`), `'data_center_room'` (`غرفة Data Center`), `'noc_soc_room'` (`غرفة NOC/SOC`), `'mdf_idf_room'` (`غرفة توزيع MDF/IDF`).
- **`RoomAttributeState` (5 states — mapped in `DESIGN.md` Section 9.1b)**:
  `'operating'` (`متوفر ويعمل`) · `'installed_inactive'` (`مركب غير مفعل`) · `'manual_only'` (`يدوي/تقليدي`) · `'not_installed'` (`غير متوفر`) · `'unknown'` (`غير معروف` — neutral badge for empty/unrecorded workbook cells; **EXCLUDED** from negative gap rollups such as "rooms lacking Wi-Fi").
- **`RoomAttributeKey` (22 standardized keys)**:
  1. `interactiveScreen` (`شاشة تفاعلية`)
  2. `projector` (`داتاشو / بروجكتور`)
  3. `camera` (`كاميرا`)
  4. `soundSystem` (`نظام صوت`)
  5. `motorizedCurtains` (`ستائر كهربائية`)
  6. `automatedAttendance` (`نظام غياب آلي`)
  7. `electronicDoors` (`أبواب إلكترونية`)
  8. `lecturerLabComputers` (`كمبيوتر المحاضر / المعمل`)
  9. `rackUnit` (`وحدة راك`)
  10. `tvDisplay` (`شاشة تليفزيون`)
  11. `wifi` (`واي فاي`)
  12. `smartBoard` (`Smart Board`)
  13. `centralControlPlatform` (`منصة تحكم مركزية`)
  14. `liveStreaming` (`إمكانية البث المباشر`)
  15. `wiredWirelessCharger` (`شاحن سلكي/لاسلكي`)
  16. `lectureCapture` (`نظام تسجيل المحاضرات`)
  17. `barcodeReader` (`قارئ باركود`)
  18. `studentInteractivePlatform` (`منصة تفاعلية للطلاب`)
  19. `cloudDigitalWhiteboard` (`سبورة رقمية سحابية`)
  20. `energyManagement` (`نظام إدارة الطاقة`)
  21. `camera360` (`كاميرا 360 درجة`)
  22. `additionalNotes` (`ملاحظات وتجهيزات مكتبية`)
- **`MohesrEquipmentCategory` (8 categories)**:
  `'dc_civil_electro'` (`Data Center civil/electromechanical`), `'passive_infrastructure'` (`Passive Infrastructure`), `'active_equipment'` (`Active Equipment`), `'it_devices'` (`IT Devices`), `'av_security'` (`AV & Security`), `'licenses_certificates'` (`Licenses / Certificates`), `'dc_preparation'` (`DC Preparation (AC/Power/Fire)`), `'other'` (`Other`).
- **`SystemDomainGroup`**: `'low_current'` · `'ict_infrastructure'` · `'digital_systems_licenses'`

### 1.4 Common Mixins (Provenance & Archiving)
- **Seed Provenance Mixin** *(mandatory on every seeded collection: `Vendor`, `Building`, `Floor`, `Space`, `SystemCategory`, `DcReadinessItem`, `EquipmentItem`, `HandoverPlan`, `HandoverPoint`, `FloorPlan`, `EngineeringDocument`, `ReadinessAssessment`, `ReadinessItem`)*:
  - `seededFromSource`: `boolean` (default `false`; set `true` by `npm run seed`)
  - `userModifiedAt`: `Date | null` (default `null`; set to `now()` on any user-initiated API mutation; `npm run seed` MUST skip any existing record where `userModifiedAt !== null` and report it as `skipped_user_modified`)
- **Soft-Archive Mixin** *(mandatory on `Building`, `Space`, `EquipmentItem`, `HandoverPoint`, `ReadinessItem` per `FR-002`)*:
  - `isArchived`: `boolean` (default `false`), `archivedAt`: `Date | null`, `archivedById`: `ObjectId? -> User`
  - Archived records are excluded by default from all dashboards, rollups, summary matrices, and active lists unless an `admin` passes `includeArchived=true`.

---

## 2. Server Collections & Schemas (`server/src/models/`)

### 2.1 `User` (`users`)
| Field | Type | Constraints / Notes |
|-------|------|---------------------|
| `_id` | `ObjectId` | Primary key |
| `email` | `string` | Unique, lowercase, trimmed (`@mansnu.edu.eg`) |
| `username` | `string` | Unique, lowercase |
| `passwordHash` | `string` | `bcrypt` hash (never returned in DTOs) |
| `fullNameAr` | `string` | Required Arabic display name (UI renders initials only — avatar uploads are out of scope) |
| `titleAr` | `string` | Department / position title in Arabic |
| `role` | `UserRole` | `'admin' \| 'inspector' \| 'executive'` |
| `phone` | `string?` | Contact phone |
| `isActive` | `boolean` | Default `true`; **re-checked against DB on every authenticated API request** |
| `mustChangePassword` | `boolean` | Default `false`; `true` on demo accounts created via `SEED_DEMO_USERS=true` |
| `createdAt`, `updatedAt` | `Date` | Mongoose timestamps |

- **Explicit DTO Contracts (`shared/src/schemas/auth.schema.ts`)**:
  - `UserDTO` *(returned by `/api/auth/login`, `/api/auth/me`, and `admin`-only `/api/users`)*: `{ id, email, username, fullNameAr, titleAr, role, phone, isActive, mustChangePassword, createdAt, updatedAt }` *(strictly excludes `passwordHash` and has no `avatarUrl`)*.
  - `UserDirectoryItemDTO` *(returned by `GET /api/users/directory` for inspector/executive dropdowns)*: `{ id, fullNameAr, role }` *(minimal — no email, phone, or account flags)*.

**Indexes**: `{ email: 1 }` (unique), `{ username: 1 }` (unique), `{ role: 1, isActive: 1 }`.

### 2.2 `Vendor` (`vendors` — Non-Login Contractors & Suppliers Directory)
| Field | Type | Constraints / Notes |
|-------|------|---------------------|
| `_id` | `ObjectId` | Primary key |
| `code` | `string` | Unique natural slug (`'TELETECH'`, `'WE'`, `'ORANGE'`) |
| `name` | `string` | Company name (e.g., `Teletech`, `WE — المصرية للاتصالات`, `Orange`) |
| `assignedSystemCodes` | `string[]` | References `SystemCategory.code` |
| `contactEngineerName` | `string` | Primary engineer contact |
| `phone` | `string` | Contact phone |
| `email` | `string` | Contact email |
| `contractReference` | `string?` | Contract / PO notes |
| `isActive` | `boolean` | Default `true` |
| `seededFromSource`, `userModifiedAt` | provenance | Seed Provenance Mixin |

**Indexes**: `{ code: 1 }` (unique), `{ assignedSystemCodes: 1 }`.

### 2.3 `Building` (`buildings`) & `Floor` (`floors`)
- **`Building`**:
  - `code`: unique string (`'DC'`, `'A'`, `'B'`, `'C'`, `'D'`, `'E'`, `'F'`, `'G'`, `'OUTDOOR'`)
  - `nameAr`: Arabic name (`مبنى A — كلية الصيدلة وكلية الاقتصاد والعلوم الإدارية`, etc.)
  - `nameEn`: English reference name
  - `facultyAr`: Faculty / operational scope
  - `isOutdoorZone`: `boolean` (true for `'OUTDOOR'` campus perimeter/ducts/manholes)
  - `fiberConnectivity`: `'dual_path' | 'single_path' | 'not_connected'`
  - `mdfCount`: `number` (integer `>= 0`; replaces boolean `hasMdf` to match `FR-006`)
  - `sortOrder`: `number`
  - `isArchived`, `archivedAt`, `archivedById`: Soft-Archive Mixin
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin
- **`Floor`**:
  - `buildingId`: `ObjectId -> Building`
  - `level`: `FloorLevel`
  - `labelAr`: Arabic floor label (`الدور الأرضي`, `الأول علوي`, etc.)
  - `sortOrder`: `number` (`-1` basement, `0` ground, `1..4` upper, `99` roof)
  - `hasIdf`: `boolean`
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin

**Indexes**: `Building: { code: 1 }` (unique), `{ isArchived: 1, sortOrder: 1 }`; `Floor: { buildingId: 1, level: 1 }` (unique).

### 2.4 `Space` (`spaces` — Rooms & 22-Attribute Smart Profile)
| Field | Type | Constraints / Notes |
|-------|------|---------------------|
| `_id` | `ObjectId` | Primary key |
| `buildingId` | `ObjectId -> Building` | Indexed |
| `floorId` | `ObjectId -> Floor` | Indexed |
| `code` | `string` | Normalized code (`'A019'`, `'C007'`, `'F110-XRAY'`, `'G307A'`) |
| `rawCode` | `string` | Exact workbook string (`'C 007'`, `'فراغ أمام العيادة F110'`) |
| `nameAr` | `string` | Arabic room name; **Building F fallback** (no room-name column): `"${code} — ${spaceTypeLabelAr}"` (e.g., `F205 — عيادة`) |
| `spaceType` | `SpaceType` | One of 17 canonical types |
| `studentCapacity` | `number \| null` | Parsed student count (`180`, `60`, `35`, etc.) |
| `areaSqm` | `number \| null` | Parsed area in `م²` (`48`, `8`, etc.) |
| `attributes` | `Record<RoomAttributeKey, RoomAttributeValue>` | Strongly validated 22-key embedded map: `{ state: RoomAttributeState, quantity?: number, sizeInches?: number, specNote?: string, rawText?: string }` *(e.g. `سمارت 86` → `{ state: 'operating', quantity: 1, sizeInches: 86 }`; `40 شاشه محاكاه` → `{ state: 'operating', quantity: 40 }`)* |
| `peripheralsSummary` | `{ labPcCount: number, officePcCount: number, zeroThinClientCount: number, printerBwCount: number, printerColorCount: number, copierCount: number, scannerCount: number }` | Extracted structured counts separating `labPcCount` (`computer_lab` / `simulation_lab` / `lab` student & lab workstations) from `officePcCount` (`office` / `control_room` / `classroom` / `lecture_hall` lecturer & staff PCs) |
| `mapPosition` | `{ floorPlanId?: ObjectId, pageNumber?: number, xPercent?: number, yPercent?: number }` | Optional floor-plan pin (per-page normalized coordinates) |
| `isArchived`, `archivedAt`, `archivedById` | archive | Soft-Archive Mixin (excluded from rollups) |
| `seededFromSource`, `userModifiedAt` | provenance | Seed Provenance Mixin |

**Indexes**: `{ buildingId: 1, code: 1 }` (unique), `{ isArchived: 1, buildingId: 1, spaceType: 1 }`, `{ 'attributes.electronicDoors.state': 1 }`, `{ 'attributes.wifi.state': 1 }`, `{ 'attributes.interactiveScreen.state': 1 }`.

### 2.5 `SystemCategory` (`system_categories`)
- `code`: unique string (`'CCTV'`, `'ACS'`, `'PA_AV'`, `'FAS'`, `'UPS'`, `'BMS'`, `'IP_TELEPHONY'`, `'NETWORK_DC'`, `'CABLING_DUCTS'`, `'RACKS'`, `'SWITCHES'`, `'WIFI'`, `'SECURITY_APPLIANCES'`, `'SERVERS_STORAGE'`, `'END_USER_IT'`, `'ERP'`, `'SIS'`, `'LMS'`, `'OFFICIAL_EMAIL'`, `'SSO'`, `'LICENSES'`)
- `nameAr`: Arabic display title
- `shortToken`: Latin `.bidi-ltr` badge token (`CCTV`, `ACS`, `PA/AV`, `FAS`, `UPS`, `BMS`, `IP Telephony`, etc.)
- `domainGroup`: `SystemDomainGroup`
- `showInProgressMatrix`: `boolean` (marks the 8 primary matrix columns in `DESIGN.md` Section 10.2)
- `isActive`: `boolean`
- `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin

### 2.6 `DcReadinessItem` (`dc_readiness_items` — MOHESR Section A)
- `systemKey`: unique string (`'internet_connectivity'`, `'precision_cooling'`, `'fire_suppression'`, `'ups'`, `'power_generator_ats'`, `'raised_floor'`, `'dc_access_control'`)
- `nameEn`, `nameAr`: Official bilingual system label
- `description`: `string` (e.g., `'WE'`; vendor name inside `description` NEVER auto-creates a `Vendor` record)
- `status`: `EquipmentStatus` *(canonical 5-state enum aligned to `DESIGN.md` Section 9.3: `'not_delivered' | 'delivered_not_installed' | 'delivered_not_approved' | 'partially_operating' | 'operating'`)*
- `rawSourceStatus`: `string?` (preserves source text such as `'Connected'` → `operating`, blank → `not_delivered`)
- `hasIssue`: `boolean` — **Exact Verbatim Rule**: `hasIssue` is `true` when `status ∈ {not_delivered, delivered_not_installed, partially_operating}` or `notes` flag a blocker; otherwise `false`.
- `notesFlagBlocker`: `boolean` (default `false`; set `true` when operational notes document an active blocker even if status is `operating` or `delivered_not_approved`)
- `responsibleVendorId`: `ObjectId? -> Vendor` *(placeholder string `'اسم الجهة او المقاول'` in source workbook MUST be imported as `null`)*
- `expectedDate`: `Date | null`
- `rawExpectedDateNote`: `string?` (preserves `'00-00-2026'`)
- `notes`: `string`
- `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin

### 2.7 `EquipmentItem` (`equipment_items` — MOHESR Section B & Campus Asset/License Inventory)
| Field | Type | Constraints / Notes |
|-------|------|---------------------|
| `_id` | `ObjectId` | Primary key |
| `seedKey` | `string` | Unique deterministic key: `"${buildingCode}:${normalizedDescriptionSlug}:r${sourceRowNumber}"` (e.g., `"DC:rack-42u:r16"`, `"B:dome-2mp-ip-qnv-6072r1:r38"`) |
| `itemCode` | `string` | Official or generated code (`'EQ-DC-001'`, `'EQ-B-001'`, etc.) |
| `mohesrCategory` | `MohesrEquipmentCategory` | One of the 8 MOHESR Summary categories (never `'Data Center'`) |
| `buildingId` | `ObjectId -> Building` | `DC` or `B` (`مبنى علوم انسانيه`) or other campus building |
| `floorId`, `spaceId` | `ObjectId?` | Optional granular location |
| `mapPosition` | `{ floorPlanId?: ObjectId, pageNumber?: number, xPercent?: number, yPercent?: number }` | Optional floor-plan equipment pin (`FR-010`), stored per page with that page's own dimensions |
| `systemId` | `ObjectId -> SystemCategory` | Linked system (`SWITCHES`, `CCTV`, `ACS`, `LICENSES`, etc.) |
| `description` | `string` | Model / item description (NFKC-normalized) |
| `quantity` | `number` | Integer `>= 1` |
| `rackTotalU`, `rackFreeU` | `number?` | Populated for `Racks` (`42U` capacity tracking) |
| `proposedDeliveryDate` | `Date \| null` | Normalized from Excel serial `44727` (`2022-06-15`) |
| `currentExpectedDate` | `Date \| null` | Target completion/delivery date (`00-00-2026` → `null` + raw note) |
| `warrantyOrLicenseExpiry` | `Date \| null` | Triggers 30-day scheduled expiry alerts & derived `isLicenseExpired` flag |
| `status` | `EquipmentStatus` | One of the **5 stored operational statuses** (`not_delivered`, `delivered_not_installed`, `delivered_not_approved`, `partially_operating`, `operating`) — NEVER overwritten by expiry |
| `rawSourceStatus` | `string?` | Preserves `'Delivered'` provenance from source sheet |
| `responsibleVendorId` | `ObjectId? -> Vendor` | E.g., `Teletech` |
| `notes` | `string` | Notes |
| `isArchived`, `archivedAt`, `archivedById` | archive | Soft-Archive Mixin (excluded from Summary matrix) |
| `seededFromSource`, `userModifiedAt` | provenance | Seed Provenance Mixin |

- **Virtual / Derived Field**:
  - `isLicenseExpired`: `boolean` — computed dynamically as `warrantyOrLicenseExpiry !== null && warrantyOrLicenseExpiry < startOfTodayUTC`. Exposed in DTOs alongside stored `status`; rendered with the Section 9.3 `ترخيص منتهٍ` overlay badge and counted in the Category × Status Summary's separate expired-licences overlay counter.

**Indexes**: `{ seedKey: 1 }` (unique), `{ isArchived: 1, mohesrCategory: 1, status: 1 }`, `{ isArchived: 1, buildingId: 1, systemId: 1, status: 1 }`, `{ responsibleVendorId: 1, status: 1 }`, `{ warrantyOrLicenseExpiry: 1 }`, `{ 'mapPosition.floorPlanId': 1 }`.

### 2.8 `HandoverPlan`, `HandoverApprovalSnapshot`, `HandoverPoint`, `InspectionRecord`, `Obstacle`
- **`HandoverPlan` (`handover_plans`)**:
  - `buildingId`, `systemId` (unique compound `{ buildingId: 1, systemId: 1 }`)
  - `targetStartDate`, `targetEndDate`: `Date`
  - `plannedPointCount`: `number` (integer `>= 0`; used alongside target dates for plan-vs-actual completion and delay highlighting per `FR-015`)
  - `leadInspectorId`: `ObjectId? -> User`
  - `approvalStatus`: `'in_progress' | 'approved'`
  - `approvedById`: `ObjectId? -> User`, `approvedAt`: `Date?`, `exceptionNotes`: `string?` *(admin-only exception notes)*
  - `approvalSnapshotId`: `ObjectId? -> HandoverApprovalSnapshot`
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin
- **`HandoverApprovalSnapshot` (`handover_approval_snapshots`)** *(immutable once written at approval time)*:
  - `handoverPlanId`: `ObjectId -> HandoverPlan` (unique)
  - `buildingId`, `buildingCode`, `buildingNameAr`
  - `systemId`, `systemCode`, `systemNameAr`
  - `approvedById`: `ObjectId -> User`, `approvedByNameAr`: `string`, `approvedAt`: `Date`
  - `exceptionNotes`: `string?` *(admin-documented exception notes; the ONLY field appendable post-approval via explicit admin exception-note action with full audit trail)*
  - `summaryMetrics`: `{ plannedPointCount, totalPoints, passedPoints, blockedPoints, notTestablePoints, closedObstacles, openExceptionObstacles }`
  - `pointRosterSnapshot`: `Array<{ handoverPointId, code, titleAr, floorLabelAr?, spaceCode?, status, revision, lastInspectedAt?, lastInspectedByNameAr? }>` *(frozen copy of every point at approval time)*
  - `obstacleLogSnapshot`: `Array<{ obstacleId, code, handoverPointCode, categoryAr, descriptionAr, severity, status, vendorName, reportedAt, closedAt?, closureDurationDays?, resolutionNotes? }>` *(frozen copy of all linked obstacles at approval time)*
  - **Report Rule**: Final Handover Certificate Report (`FR-023 #3`) is generated **strictly from `HandoverApprovalSnapshot`**, never from live mutable `HandoverPoint` / `Obstacle` collections.
- **`HandoverPoint` (`handover_points`)**:
  - `code`: unique string (`'HP-G-ACS-001'`, etc.)
  - `buildingId`, `floorId?`, `spaceId?`, `systemId`, `equipmentItemId?`
  - `titleAr`, `descriptionAr`: `string`
  - `assignedInspectorId`: `ObjectId? -> User`
  - `responsibleVendorId`: `ObjectId? -> Vendor`
  - `status`: `InspectionStatus` (`'pending' | 'passed' | 'blocked' | 'not_testable'`)
  - `revision`: `number` (monotonically increasing integer starting at `1`; incremented atomically on every state transition; used with `baseRevision` for two-way offline conflict protection)
  - *(No singular `activeObstacleId`: a `HandoverPoint` may carry multiple obstacles simultaneously; active blocking obstacles are queried via `Obstacle` where `handoverPointId == _id && status ∈ {'open', 'in_progress', 'awaiting_retest'}`.)*
  - `lastInspectedAt`: `Date?`, `lastInspectedById`: `ObjectId? -> User`
  - `mapMarker`: `{ floorPlanId?: ObjectId, pageNumber?: number, xPercent?: number, yPercent?: number }`
  - `isArchived`, `archivedAt`, `archivedById`: Soft-Archive Mixin (excluded from progress matrix & approval gates)
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin
  - **Indexes**: `{ code: 1 }` (unique), `{ isArchived: 1, buildingId: 1, systemId: 1, status: 1 }`, `{ isArchived: 1, assignedInspectorId: 1, buildingId: 1, status: 1 }`, `{ 'mapMarker.floorPlanId': 1 }`.
- **`InspectionRecord` (`inspection_records`)**:
  - `clientOperationId`: `string` (**UNIQUE database index** `{ clientOperationId: 1 }` for engineered idempotency)
  - `handoverPointId`: `ObjectId -> HandoverPoint`
  - `targetObstacleId`: `ObjectId? -> Obstacle` (populated when `inspectionType === 'obstacle_retest'`)
  - `baseRevision`: `number` (the `HandoverPoint.revision` observed by the client when capturing the inspection/re-test)
  - `inspectorId`: `ObjectId -> User`
  - `inspectionType`: `'initial_or_followup' | 'obstacle_retest'`
  - `result`: `'passed' | 'blocked' | 'not_testable'`
  - `notes`: `string`
  - `photoFileIds`: `string[]` (references `StoredFile.fileId` UUID/ULIDs resolved from `clientPhotoIds[]`)
  - `capturedOffline`: `boolean`
  - `capturedAt`: `Date` *(device capture timestamp — **advisory metadata only**; NEVER used to decide ordering)*
  - `syncedAt`: `Date` (server receipt timestamp)
  - `syncOutcome`: `'applied' | 'duplicate_noop' | 'conflict_preserved_blocked' | 'conflict_review_created' | 'rejected_locked'`
  - **Indexes**: `{ clientOperationId: 1 }` (**unique**), `{ handoverPointId: 1, syncedAt: -1 }`, `{ inspectorId: 1, syncedAt: -1 }`.
- **`Obstacle` (`obstacles`)**:
  - `code`: unique string (`'OBS-2026-0001'`)
  - `clientOperationId`: `string?` (**UNIQUE sparse database index** `{ clientOperationId: 1 }` so retried blocked inspection batches can NEVER create duplicate obstacles)
  - `handoverPointId`: `ObjectId -> HandoverPoint`
  - `buildingId`, `floorId?`, `spaceId?`, `systemId`
  - `categoryAr`: `string` (`انقطاع تغذية`, `أبواب إلكترونية غير مفعلة`, `نقص كابلات`, `عدم اكتمال برمجة`, etc.)
  - `descriptionAr`: `string`
  - `severity`: `ObstacleSeverity` (`'critical' | 'high' | 'medium' | 'low'`)
  - `status`: `ObstacleStatus` (`'open' | 'conflict_review' | 'in_progress' | 'awaiting_retest' | 'closed'`)
  - `responsibleVendorId`: `ObjectId -> Vendor`
  - `reportedById`: `ObjectId -> User`, `reportedAt`: `Date`
  - `targetDeadline`: `Date`
  - `evidenceFileIds`: `string[]` (`StoredFile.fileId` UUID/ULIDs)
  - `resolutionNotes`: `string?`, `resolutionFileIds`: `string[]`
  - `retestedById`: `ObjectId? -> User`, `closedAt`: `Date?`
  - `conflictResolvedById`: `ObjectId? -> User`, `conflictResolvedAt`: `Date?`, `conflictResolution`: `'confirmed' | 'discarded' | null`
  - **Virtual / Computed Fields**: `isOverdue` (`status ∈ {'open', 'in_progress', 'awaiting_retest'} && targetDeadline < now`), `closureDurationDays` (`closedAt ? ceil((closedAt - reportedAt)/86400000) : null`).
  - **Indexes**: `{ code: 1 }` (unique), `{ clientOperationId: 1 }` (**unique, sparse**), `{ handoverPointId: 1, status: 1 }`, `{ status: 1, targetDeadline: 1 }`, `{ responsibleVendorId: 1, status: 1 }`, `{ buildingId: 1, systemId: 1, status: 1 }`.

### 2.9 `StoredFile`, `FloorPlan`, `EngineeringDocument`
- **`StoredFile` (`stored_files`)**:
  - `fileId`: `string` (**UNIQUE** unguessable UUIDv4 or ULID exposed in `/api/files/:fileId`; Mongo `_id` is never exposed in URLs)
  - `originalName`, `storageRelativePath`, `mimeType` *(verified via magic-byte content sniffing beyond client MIME)*, `sizeBytes`, `sha256`, `uploadedById`, `createdAt`
  - `category`: `'floor_plan' | 'engineering_doc' | 'inspection_photo'` *(no `'avatar'` — avatars are out of scope)*
  - `clientPhotoId`: `string?` (**unique, sparse** — links chunked offline photo upload to its queued inspection/re-test)
  - `clientOperationId`: `string?` (indexed `{ clientOperationId: 1 }` — links pre-uploaded photo to its pending sync operation)
  - `linkedEntityType`: `'floor_plan' | 'engineering_doc' | 'inspection' | 'obstacle' | null`, `linkedEntityId`: `string?` (enables per-entity authorization check on download)
  - `isOrphanCandidate`: `boolean` (default `false`; set `true` on chunked inspection photo upload until bound to a committed `InspectionRecord`/`Obstacle`; swept and deleted from `UPLOAD_DIR` + DB if still orphan after 24h)
  - **Indexes**: `{ fileId: 1 }` (unique), `{ clientPhotoId: 1 }` (unique, sparse), `{ clientOperationId: 1 }`, `{ isOrphanCandidate: 1, createdAt: 1 }`.
- **`FloorPlan` (`floor_plans`)**:
  - `scope`: `'campus' | 'floor'`
  - `buildingId?`, `floorId?`
  - `titleAr`: `string`
  - `currentVersion`: `number` (`1`, `2`, …)
  - `fileId`: `string -> StoredFile.fileId` (`PNG`/`JPG`/`WebP`/`SVG`/`PDF`), `fileKind`: `'image' | 'pdf'`, `pageCount`: `number` (default `1`)
  - `pageDimensions`: `Array<{ pageNumber: number, widthPx: number, heightPx: number, rotationDeg: 0 | 90 | 180 | 270 }>` (normalizes mixed PDF page sizes and page rotations at render)
  - `versions`: `Array<{ version: number, fileId: string, uploadedById: ObjectId, uploadedAt: Date, notes?: string }>`
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin
  - *(Markers live on `HandoverPoint.mapMarker`, `Space.mapPosition`, `EquipmentItem.mapPosition`, and standalone `customMarkers[]` using `{ pageNumber, xPercent, yPercent }` normalized to that page's dimensions, rendered INSIDE the zoom/pan transformed layer so `v1` → `v2` retains all placed markers per Clarification 3.)*
- **`EngineeringDocument` (`engineering_documents`)**:
  - `code`, `titleAr`, `docType` (`'as_built' | 'cad_dwg' | 'manual_cert' | 'cable_test_otdr_fluke' | 'license' | 'handover_protocol'`)
  - `fileBadge`: `'PDF' | 'DWG' | 'DXF' | 'XLSX' | 'OTHER'`
  - `buildingId?`, `systemId?`, `vendorId?`
  - `currentVersion`: `number`
  - `currentFileId`: `string -> StoredFile.fileId`
  - `versions`: `Array<{ version: number, fileId: string, sizeBytes: number, uploadedById: ObjectId, uploadedAt: Date, changeNote?: string }>`
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin

### 2.10 `ReadinessAssessment` & `ReadinessItem` (`readiness_assessments`, `readiness_items` — MOHESR V2)
- **`ReadinessAssessment`** (singleton / versioned campus assessment header):
  - `universityInfo`: all 15 fields (`universityName`, `universityType`, `assessmentDate`, `assessorNameTitle`, `facultiesOnCampus`, `facultiesOffCampus`, `totalDepartmentsUnits`, `buildingsMainCampus`, `buildingsOffCampus`, `enrolledStudents`, `academicStaffCount`, `administrativeStaffCount`, `itContactNameTitle`, `itContactPhone`, `itContactEmail`)
  - `generalNotes`: `{ strengths: string[], gapsRisks: string[], priorityActions: string[], additionalComments: string[] }`
  - `signOff`: `{ assessedByName?: string, assessedDate?: string }`
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin
- **`ReadinessItem`** (`153` canonical documents across `6` Sections and **exactly `20` storage sub-tables**):
  - `code`: unique string (`'CV-01'` .. `'G-04g'`, 153 items including `N-03a` and `N-03b`)
  - `sectionNumber`: `1 | 2 | 3 | 4 | 5 | 6`
  - `sectionTitleEn`, `sectionTitleAr`: `string`
  - `subTableIndex`: `1..20` (exact 1-to-1 bijection with the 20 `subTableCode` values)
  - `subTableCode`: **exact 20-value enum** (`'1.A' | '1.B' | '1.C' | '2.A' | '2.A2' | '2.B' | '2.B1' | '2.B2' | '2.C_D' | '3.A' | '3.B' | '4.A' | '4.B' | '4.C' | '4.D' | '5.A' | '5.B' | '6.A' | '6.LEG' | '6.B'`) — merging source sections `2.C` and `2.D` (`P-01`..`D-05` + `PS-01`..`PS-06`) into single code `'2.C_D'` (`subTableIndex: 9`)
  - `subTableTitle`: `string`
  - `sortOrder`: `number` (`1..153`)
  - `promptEn`: `string` (parsed verbatim from `.docx`)
  - `promptAr`: `string` (loaded from the reviewed 153-item authored seed data file — runtime machine-invented prompts are forbidden)
  - `referenceBenchmarkEn`, `referenceBenchmarkAr`: `string`
  - `response`: `ReadinessResponse` (`'yes' | 'partially' | 'no' | 'na' | 'unanswered'`)
  - `observedValueText`: `string` (preserves quantitative/descriptive answers such as `'454'`, `'70%'`, `'200 Mbps'`, `'Printers :18 / Copier :39 / Scanner:5'`, `'8 Engineers'`)
  - `liveMetricKey`: optional enum (`'campus_buildings_count' | 'smart_classrooms_count' | 'interactive_screens_count' | 'lab_pcs_count' | 'printers_copiers_scanners' | 'access_switches_count' | 'core_switches_count' | 'wifi_aps_count' | 'physical_servers_count' | 'ip_cameras_count' | 'servers_warranty_pct'`) computed dynamically at read time across non-archived records without overwriting `observedValueText`
  - `notes`: `string`
  - `evidenceDocumentIds`: `ObjectId[] -> EngineeringDocument`
  - `remediationAction`: `{ description?: string, ownerType?: 'user' | 'vendor', ownerUserId?: ObjectId, ownerVendorId?: ObjectId, targetDate?: Date, status?: 'open' | 'in_progress' | 'done' }` *(owner may be an internal `User` OR an external `Vendor`)*
  - `isArchived`, `archivedAt`, `archivedById`: Soft-Archive Mixin (excluded from compliance score rollups)
  - `seededFromSource`, `userModifiedAt`: Seed Provenance Mixin

**Indexes**: `{ code: 1 }` (unique), `{ isArchived: 1, sectionNumber: 1, subTableIndex: 1, sortOrder: 1 }`.

### 2.11 `AuditEntry` (`audit_entries`) & `Notification` (`notifications`)
- **`AuditEntry`** *(append-only — no update/delete endpoints or Mongoose hooks allowed; **written inside the same MongoDB transaction or outbox as every mutating operation**, and also written on logins, file downloads, and report exports)*:
  - `actorId`: `ObjectId -> User`, `actorNameAr`: `string`, `actorRole`: `UserRole`
  - `entityType`: `'auth' | 'user' | 'vendor' | 'building' | 'space' | 'system' | 'dc_readiness' | 'equipment' | 'handover_plan' | 'handover_approval_snapshot' | 'handover_point' | 'inspection' | 'obstacle' | 'floor_plan' | 'document' | 'file_download' | 'report' | 'readiness_item' | 'readiness_assessment'`
  - `entityId`: `string`, `entityCode`: `string?`
  - `actionAr`: `string`, `tone`: `'latest' | 'success' | 'danger' | 'standard'`
  - `previousState`: `Record<string, unknown> | null`
  - `newState`: `Record<string, unknown> | null`
  - `notes`: `string?`
  - `createdAt`: `Date` (indexed `{ entityType: 1, entityId: 1, createdAt: -1 }`, `{ createdAt: -1 }`)
- **`Notification` (`notifications`)**:
  - `recipientUserId`: `ObjectId -> User`
  - `kind`: `'obstacle_approaching_deadline' | 'obstacle_overdue' | 'awaiting_retest' | 'sync_conflict' | 'conflict_review_required' | 'license_expiring' | 'plan_delayed'`
  - `titleAr`, `bodyAr`, `linkPath`: `string`
  - `isRead`: `boolean`
  - `dedupeKey`: unique per `(recipientUserId, dedupeKey)` so scheduled alert sweeps never spam duplicate bells.

---

## 3. Client Offline Database (`client/src/offline/db.ts` — `Dexie.js`)

| Table | Key & Indexes | Stored Payload |
|-------|---------------|----------------|
| `assignedPointsCache` | `id, buildingId, systemId, status` | Cached `HandoverPointDTO` (including `revision` and linked open/`awaiting_retest` obstacles for offline re-tests) + building/floor/space/system/vendor display labels for `فحصي` |
| `offlineInspectionQueue` | `clientOperationId, operationType, handoverPointId, syncState, capturedAt` | `{ clientOperationId, operationType: 'inspection' \| 'obstacle_retest', handoverPointId, targetObstacleId?, baseRevision, result, notes, obstaclePayload?, resolutionNotes?, photoClientIds: string[], capturedAt, syncState: 'queued' \| 'uploading_photos' \| 'syncing' \| 'awaiting_photos' \| 'error', lastError? }` |
| `offlinePhotoBlobs` | `clientPhotoId, clientOperationId, uploadState` | `{ clientPhotoId, clientOperationId, fileName, mimeType, sizeBytes, blob: Blob, uploadState: 'pending' \| 'uploading' \| 'uploaded' \| 'error', serverFileId?, lastError? }` |

- **Sequential Batch Draining**: Client uploads pending `offlinePhotoBlobs` (chunked separately, carrying `clientPhotoId` + `clientOperationId`) BEFORE or WITH batches of at most **50 operations** per `POST /api/inspections/sync` call, draining sequentially until the queue is empty.
- **Shared-Tablet Logout Wipe**: Calling logout MUST immediately delete/clear all three Dexie tables (`assignedPointsCache`, `offlineInspectionQueue`, `offlinePhotoBlobs`), purge cached photo blobs, and clear the stored Bearer JWT token.

---

## 4. State Transition Rules

1. **`HandoverPoint.status` & `revision` (Two-Way Conflict Protection)**:
   - Initial: `status = 'pending'`, `revision = 1`. Every committed mutation increments `revision` by `1`.
   - **Final-Handover Lock Rule**: Once parent `HandoverPlan.approvalStatus === 'approved'`, **NO mutations remain allowed on locked handover points except admin-documented exception notes**. Any online or offline inspection/re-test targeting a locked point is rejected (`rejected_locked`) and recorded in `AuditEntry`.
   - **Offline `passed` vs active `blocked`**: An offline `passed` submission NEVER overwrites an active `blocked` point (`status === 'blocked'` with >=1 open/`in_progress`/`awaiting_retest` obstacle). The server logs the offline attempt in `InspectionRecord` & `AuditEntry`, preserves `blocked`, notifies inspector + `admin`, and returns `conflict_preserved_blocked`.
   - **Offline `blocked` vs already-`passed` (unlocked)**: If an offline `blocked` arrives when `HandoverPoint.status === 'passed'` (and `baseRevision < current revision`, unlocked), it MUST NOT silently regress the point to `blocked`. Instead, the server creates the `Obstacle` with `status = 'conflict_review'`, keeps `HandoverPoint.status = 'passed'` pending review, notifies `admin` + the assigned inspector, logs an `AuditEntry`, and returns `conflict_review_created`. Confirming the review transitions the obstacle to `open` and the point to `blocked` (`revision++`); discarding closes/archives the conflict review without affecting the `passed` point.
   - **Blocked Photo Gate**: A `blocked` inspection (online or offline) MUST NOT be committed as complete until all its referenced `clientPhotoIds[]` have been received and verified by the server; unreceived-photo operations return `awaiting_photos` without mutating `HandoverPoint` or creating an `Obstacle`.
   - **Advisory Timestamps**: Device `capturedAt` is advisory metadata only — ordering and conflict detection are decided strictly by `baseRevision` vs `HandoverPoint.revision`, never by device clock alone.
2. **`Obstacle.status` & Multi-Obstacle Closure Rule**:
   - `open` (or `conflict_review` → confirmed to `open`, or discarded) → `in_progress` → `awaiting_retest` → `closed`.
   - **Re-Test Authorization**: Only the obstacle's **assigned inspector** (`HandoverPoint.assignedInspectorId`) or an **`admin`** may submit a re-test (online or via the offline sync queue with `clientOperationId`).
   - **Multi-Obstacle Point Pass Rule**: A `HandoverPoint` may carry multiple obstacles simultaneously. Closing one obstacle via a passing re-test (`inspectionType = 'obstacle_retest'`, `result = 'passed'`, non-empty `resolutionNotes`) sets `HandoverPoint.status = 'passed'` (and `revision++`) **ONLY IF zero other `open`, `in_progress`, or `awaiting_retest` obstacles remain on that `HandoverPoint`**; otherwise the point remains `blocked`. If a re-test fails (`result = 'blocked'`), `Obstacle.status` returns to `in_progress` with an appended `AuditEntry` rejection reason.
3. **`HandoverPlan.approvalStatus` & `HandoverApprovalSnapshot`**:
   - `in_progress` → `approved` (`admin` only): permitted when `100%` of non-archived points for `(buildingId, systemId)` are `passed` and `0` linked obstacles remain non-closed, OR when `admin` supplies explicit **admin exception notes** (`exceptionNotes`).
   - Atomically creates an immutable `HandoverApprovalSnapshot` freezing the point roster, statuses, and obstacle log at approval time, and locks all underlying points against mutations (except admin-documented exception notes).
