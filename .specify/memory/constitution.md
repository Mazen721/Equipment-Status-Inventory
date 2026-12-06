<!--
Sync Impact Report
- Version change: 0.0.0 (uninitialized template) → 1.0.0
- Modified principles:
  - Template Principle 1 → I. Visual Identity & Design System Fidelity (`DESIGN.md` Single Source of Truth) (NON-NEGOTIABLE)
  - Template Principle 2 → II. Native Arabic-First & RTL Architecture (NON-NEGOTIABLE)
  - Template Principle 3 → III. Monorepo Layout, Full-Stack TypeScript Strictness & Early Cloud Readiness
  - Template Principle 4 → IV. Internal University Security, RBAC & Immutable Audit Trail (NON-NEGOTIABLE)
  - Template Principle 5 → V. Field-Ready Mobile UX, Offline Sync & Mandatory Viewport Verification (NON-NEGOTIABLE)
- Added sections:
  - Canonical Reference Data & Domain Integrity
  - Quality Gates & Verification Workflow
- Removed sections: None
- Follow-up TODOs: None
-->

# Mansoura National University (MNU) Low-Current Systems & Digital Transformation Platform Constitution

## Core Principles

### I. Visual Identity & Design System Fidelity (`DESIGN.md` Single Source of Truth) (NON-NEGOTIABLE)

Every screen, component, chart, status badge, modal, bottom sheet, mobile dock, Excel export, and
A4 printable report MUST strictly conform to `DESIGN.md` in the repository root so this platform
operates as an unmistakable sibling to MNU's "Dorak (دورك)" platform:

- **Exclusive Palette & Contrast Guardrails**: Surfaces and components MUST use only MNU deep navy
  `#04143b` (`#061d56`, `#082773`, `#a9c0f9`, `#d1defc`), institutional gold `#d4af37` (`#e6c65c`,
  `#fbf6e0`), emerald `#10b981`, and the calm light canvas `#f4f7fa` (`#e9eef5` body gradient end)
  with white `#ffffff` cards (`#f8fafc` muted headers/strips). Legacy navy `#122f4a` or `#1f4e79`
  MUST NEVER be used, a dark-mode toggle MUST NEVER be added, white text MUST NEVER be placed on
  `#d4af37` gold fills (`--color-text-on-gold: #04143b` is mandatory), and decorative "AI slop"
  (colored top strips on KPI cards, arbitrary gradients, stacked drop shadows, rainbow icon sets)
  is strictly forbidden.
- **Official Brand Asset Rule**: During project setup, `reference-data/brand/mnu-emblem.png` MUST
  be copied into `client/public/` and rendered inside the `#f4f7fa` light logo zone at the
  inline-start of the `#04143b` header (`80px` desktop bar / `64px` logo; `60px` mobile bar /
  `44px` logo) alongside the Arabic platform title «منصة أنظمة التيار الخفيف والتحول الرقمي» in
  Cairo (as well as on login cards and A4 print mastheads), and `mnu-emblem.png` MUST serve as the
  browser favicon source. If the emblem image fails to load or is absent, the UI MUST reserve a
  clean empty slot of identical dimensions with zero layout shift — placeholder SVGs, shields,
  graduation caps, monograms, or generic icons MUST NEVER be invented, drawn, or substituted.
- **Canonical Status Matrices**: Every status chip MUST map strictly to the four Status Badge
  Matrices defined in `DESIGN.md` Section 9 (Handover-Point Inspection Result, Obstacle Lifecycle
  & Severity, Equipment/Delivery Status, and Digital-Readiness Checklist Response) using the `26px`
  pill anatomy with a leading `6px` dot. Ad-hoc status colors are forbidden, and progress bars MUST
  always pair color fills with an explicit numeric percentage label.

**Rationale**: University leadership and engineering teams move directly between Dorak and this
platform; strict visual discipline preserves institutional trust, readability, and accessibility.

### II. Native Arabic-First & RTL Architecture (NON-NEGOTIABLE)

The platform is an official Arabic-first engineering and governance system built natively for
right-to-left reading and interaction:

- **Root & Copy**: The root HTML document MUST declare `<html lang="ar" dir="rtl">`. All UI labels,
  navigation items, table headers, filters, badges, empty states, dialogs, toasts, validation
  messages, chart axes/legends/tooltips, Excel headers, and printable reports MUST be written in
  clear institutional Arabic.
- **Cairo Typography & Tabular Numerals**: `'Cairo', sans-serif` (weights `400, 500, 600, 700, 800`
  with `font-display: swap` and forced `font-family: inherit` on `button`, `input`, `select`, and
  `textarea`) MUST be used exclusively across all surfaces. `letter-spacing: 0` MUST be enforced
  everywhere so Arabic ligatures are never severed, line-height MUST stay `>= 1.35` on headings and
  `>= 1.6` on body copy, and `font-variant-numeric: tabular-nums` MUST be applied to all KPI
  counters, percentages, dates, quantities, and numeric columns.
- **Logical CSS & Directional Icons**: Components and stylesheets MUST use CSS logical properties
  exclusively (`margin-inline-start/end`, `padding-inline-start/end`, `inset-inline-start/end`,
  `border-inline-start`, `text-align: start`); physical `left` and `right` layout properties are
  forbidden. Directional navigation arrows/chevrons MUST mirror in RTL while non-directional glyphs
  (checkmarks, clocks, search, upload/download, warnings, device icons) MUST NOT mirror.
- **Untranslated Technical Tokens & Bidi Isolation**: Standard English technical acronyms, model
  numbers, room codes, IP addresses, filenames, and checklist codes (`CCTV`, `ACS`, `PA/AV`, `FAS`,
  `UPS`, `BMS`, `MDF`, `IDF`, `ERP`, `SIS`, `LMS`, `SSO`, `SIEM`, `SOC`, `VLAN`, `Thin Client`,
  `All-in-One`, `Zero Client`, `Smart Board`, `CV-01`, `A019`, etc.) MUST remain untranslated and
  MUST be wrapped in `.bidi-ltr` (`direction: ltr; unicode-bidi: isolate; display: inline-block;`).

**Rationale**: Retrofitting RTL onto LTR layouts causes broken alignment, bidi text corruption in
mixed Arabic/alphanumeric engineering strings, and severed Arabic typography.

### III. Monorepo Layout, Full-Stack TypeScript Strictness & Early Cloud Readiness

The codebase MUST maintain a cohesive full-stack TypeScript monorepo that runs deterministically
from the repository root and stays continuously deployable to target cloud infrastructure:

- **Root-Managed Workspace**: A root `package.json` MUST orchestrate `client/` (React frontend),
  `server/` (Express backend), and `shared/` (shared TypeScript types, canonical status enums, and
  `Zod` validation schemas) so the entire stack can be developed, built, typechecked, tested, and
  seeded from the project root (`npm run dev`, `npm run build`, `npm run seed`,
  `npm run typecheck`, `npm test`).
- **End-to-End Type & Schema Strictness**: TypeScript `"strict": true` MUST be enabled across
  `shared/`, `server/`, and `client/` with zero unjustified `any`. `Zod` schemas and status enums
  exported from `shared/` MUST act as the single source of truth for client forms, API request/
  response validation, database persistence, and dashboard summary aggregations.
- **Vercel + Railway Cloud Readiness**: From the foundational phase onward, `client/` MUST remain
  ready for zero-friction deployment on **Vercel** (`vercel.json` with SPA rewrites and
  `VITE_API_URL` support), and `server/` + MongoDB MUST remain ready for deployment on **Railway**
  using modern Railway TypeScript IaC (`.railway/railway.ts` and `server/Dockerfile`, exposing
  `GET /api/health`, strict `CORS` restricted to explicit `CLIENT_URL` plus project-scoped Vercel
  preview origins matched via `VERCEL_PROJECT_SLUG` only when `ALLOW_VERCEL_PREVIEWS=true` —
  defaulting to `false` in production and forbidding bare `*.vercel.app` wildcards — and
  persistent `UPLOAD_DIR` volume storage with coordinated backup/monitoring). Deprecated
  `railway.json` and `railway.toml` files MUST NEVER be created.

**Rationale**: Shared contracts eliminate client/server enum and calculation drift, while early
Vercel and Railway IaC prevents late-stage deployment rewrites, CORS breakages, and ephemeral file
loss.

### IV. Internal University Security, RBAC & Immutable Audit Trail (NON-NEGOTIABLE)

Platform access, evidence storage, and handover governance MUST uphold strict internal university
accountability:

- **Internal-Only Authentication**: Login accounts are strictly restricted to internal MNU
  personnel across exactly three roles: `admin`, `inspector`, and `executive`. External contractors
  and vendors MUST NOT be granted user accounts or login access; they MUST be managed strictly as
  reference directory entities linked to equipment items, handover points, obstacles, and exported
  official reports.
- **Server-Side RBAC & Protected Assets**: Every API endpoint MUST enforce server-side Role-Based
  Access Control (`RBAC`) matching the caller's authenticated role rather than relying on client UI
  visibility. Uploaded floor plans, engineering drawings, manuals, certificates, and inspection
  photos MUST be stored outside unauthenticated static directories and served exclusively through
  authenticated API routes.
- **Immutable Audit Timeline**: Every state-changing action (inspection result submission or
  retest, obstacle creation/status change/closure, equipment status update, digital-readiness
  checklist edit, or handover approval/rejection) MUST record an append-only Audit Timeline entry
  capturing the actor, role, timestamp, previous state, new state, and notes.

**Rationale**: Formal engineering handover and MOHESR readiness reporting require tamper-evident
traceability and clear separation between university verifiers and external suppliers.

### V. Field-Ready Mobile UX, Offline Sync & Mandatory Viewport Verification (NON-NEGOTIABLE)

Field inspectors operate on smartphones inside multi-story campus buildings where cellular and
Wi-Fi coverage can drop:

- **One-Handed Field Ergonomics**: Mobile controls MUST provide `>= 44×44px` touch targets, field
  inspection result selection MUST use three `>= 52px` segmented buttons (`ناجح`, `معوق`,
  `غير قابل للفحص`) that expand the required inline obstacle form when `معوق` is selected, mobile
  inputs MUST render at `>= 16px` font size to prevent mobile browser auto-zoom, and page containers
  MUST include `padding-bottom: calc(80px + env(safe-area-inset-bottom))` above the `#04143b`
  4–5 item bottom dock.
- **Offline-First Inspection Sync**: Field inspection workflows MUST persist queued inspection
  results, obstacle re-tests, and attached evidence locally on the device when offline, surface a
  persistent Arabic offline banner with a pending-sync count badge (and a visible "open the app to
  complete sync" pending state for iOS Safari where background sync is unavailable), and
  synchronize automatically and idempotently while the app is open/foregrounded once connectivity
  returns.
- **Mandatory Viewport Gate (`DESIGN.md` Section 11)**: Every screen, responsive table/mobile card
  view, Building × System progress matrix, modal/bottom-sheet, and interactive plan viewer MUST be
  verified at desktop (`1440×900`, `1280×800`) and mobile (`390×844`, `360×740`) with zero
  horizontal overflow (`scrollWidth <= clientWidth`), single-row desktop navigation at `1280px`,
  and real viewport screenshots (`390×844`) rather than full-page strips.

**Rationale**: A handover tool that fails one-thumb ergonomics, loses inspections in dead zones, or
overflows narrow phone screens cannot be used reliably during on-site walkthroughs.

## Canonical Reference Data & Domain Integrity

- **Authoritative Seed Sources**: Automated seeding (`npm run seed`) MUST ingest official MNU
  datasets from `reference-data/specs-and-checklists/` and `reference-data/buildings-survey/`
  idempotently so repeated runs never duplicate buildings, spaces, equipment rows, or checklist
  items, and MUST NEVER overwrite records modified by users after first seed (`userModifiedAt !== null`,
  reported as `skipped_user_modified`).
- **Known Source Normalization**: Seed and import parsers MUST explicitly normalize the documented
  spreadsheet quirks recorded in `reference-data/README.md` — including raw `Delivered` status
  values and Arabic Presentation Forms (`NFKC`) on Humanities Building (`مبنى علوم انسانيه`) rows
  in `equipment-status-inventory-v2.xlsx`, general column-shift detection and row-shape validation
  across building surveys, split `داتاشو`/`بروجكتور` columns and omitted room-name column in
  `building-F-dentistry.xlsx`, and merged floor-label cells in `building-G-medicine.xlsx` — mapping
  every status cleanly into the canonical `shared/` enums.
- **Duplicate Archive Exclusion**: Files under `reference-data/duplicates-archive/` exist solely
  for historical provenance and MUST NEVER be imported by seed scripts or automated migrations.

## Quality Gates & Verification Workflow

No feature specification, implementation plan, or code change is complete until all of the
following gates pass:

1. **Design & RTL Compliance Gate**: Zero violations against `DESIGN.md` Section 11 failure
   criteria (palette tokens, emblem light-zone & non-substitution rule, Cairo `letter-spacing: 0` +
   `tabular-nums`, logical CSS properties, `.bidi-ltr` isolation, and canonical Section 9 badges).
2. **Multi-Viewport Layout Gate**: Verified at `1440×900`, `1280×800`, `390×844`, and `360×740`
   with `scrollWidth <= clientWidth` across data tables, mobile card stacks, bottom sheets, and map
   markers.
3. **Type, Test & Build Gate**: Root `npm run typecheck`, `npm test`, and `npm run build` succeed
   with `"strict": true` across `shared/`, `server/`, and `client/`.
4. **Security & Audit Gate**: Every new or modified API route enforces server-side RBAC for
   `admin`, `inspector`, and `executive`, protects uploaded files behind authentication, and writes
   an immutable Audit Timeline record on state transitions.
5. **Cloud Config Gate**: Deployment manifests remain valid for Vercel (`client/`) and Railway
   TypeScript IaC (`.railway/railway.ts` + `server/Dockerfile`), with zero legacy `railway.json` or
   `railway.toml` files.

## Governance

This Constitution and `DESIGN.md` supersede all conflicting conventions, ad-hoc preferences, or
generated boilerplate across specifications (`spec.md`), implementation plans (`plan.md`), task
breakdowns (`tasks.md`), and source code.

- **Amendment Procedure**: Any amendment to this Constitution MUST document the concrete rationale,
  update `.specify/memory/constitution.md`, verify alignment with `DESIGN.md`, and assess impact on
  active specs, shared `Zod` contracts, and deployment manifests before implementation proceeds.
- **Versioning Policy**: This Constitution follows Semantic Versioning (`MAJOR.MINOR.PATCH`):
  - `MAJOR`: Backward-incompatible governance changes, principle removals, or redefinitions of
    non-negotiable security, RTL, or design-system rules.
  - `MINOR`: Addition of a new governance principle or section, or materially expanded compliance
    gates.
  - `PATCH`: Wording clarifications, formatting improvements, or non-semantic refinements.
- **Compliance Review**: Every `/speckit-plan`, `/speckit-analyze`, `/speckit-implement`, and code
  review MUST explicitly verify compliance against Principles I–V and the Quality Gates above. Any
  violation blocks task completion until remediated.

**Version**: 1.0.0 | **Ratified**: 2026-12-06 | **Last Amended**: 2026-12-06
