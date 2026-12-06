# DESIGN.md — Visual Identity & UI System Specification

> **Status:** Authoritative Single Source of Truth
> **Scope:** Complete visual identity, layout architecture, component anatomy, RTL rules, and viewport verification standards for the **Low-Current Systems Platform — منصة أنظمة التيار الخفيف والتحول الرقمي** at Mansoura National University (جامعة المنصورة الأهلية).
> **Lineage:** This platform is a sibling of **Dorak (دورك)** — the university volunteering platform. It MUST look and feel like the same product family: same navy, same gold, same Cairo typeface, same header, same cards, same mobile dock. A user moving from Dorak to this platform should feel they never left the same system.

Every specification, implementation plan, component, stylesheet, and visual test in this repository MUST conform to this document. Do not introduce alternate palettes, secondary fonts, or substitute brand assets.

---

## 1. Design Philosophy & Family Lineage

1. **Same DNA as Dorak:** Deep university navy (`#04143b` — sampled from the MNU emblem itself) anchors the header and primary actions; institutional gold (`#d4af37`) signals the active location and key highlights; white cards sit on the calm light canvas (`#f4f7fa`).
2. **Arabic-First, Full RTL Native:** Built in Arabic (`dir="rtl"`, `lang="ar"`) using the **Cairo** typeface across every surface — tables, badges, forms, charts, maps labels, and print reports.
3. **Calm, Conventional, Official:** Standard website patterns, quiet colours, generous whitespace. This is an engineering/administration tool used by university leadership and field teams — it must look official, not experimental.
4. **NO "AI slop":** No decorative coloured strips on top of KPI cards, no random gradients, no rainbow icon sets, no invented chrome. Hierarchy comes from spacing, typography, and semantic status colours only.
5. **Field-Ready Mobile:** Inspectors work on phones inside buildings, sometimes offline. Every field workflow must be one-thumb usable and verified at **390×844** and **360×740**.

---

## 2. Brand Identity & Logo Rules

### 2.1 Header Lockup (exactly as Dorak)
- The header carries the **complete university lockup artwork** (the original PNG: university emblem + «جامعة المنصورة الأهلية» + platform wordmark) — never the symbol alone, never re-typed name text beside it.
- The lockup sits on a **light logo zone** (`#f4f7fa`) at the inline-start of the navy bar — the symbol's navy parts are the same navy as the bar, so the lockup must never sit directly on navy without its light backing.
- **Header size (Dorak V1, binding):** logo height `64px` / bar height `80px` on desktop; logo `44px` / bar `60px` on mobile.
- Login/Register screens: the lockup large and centred on the light card (`250px` wide, `220px` on small screens) with the platform name as the heading under it.

### 2.2 Favicon
- Browser tab icon = **symbol-only** trace of the emblem, transparent background, symbol filling ~99% of height. The favicon rule applies ONLY to the tab icon — never use the symbol alone as the site logo.

### 2.3 Strict Missing-Asset Policy (Non-Negotiable)
- **NEVER invent, generate, draw, or substitute a logo** if the lockup asset does not exist on disk or fails to load.
- Forbidden substitutes: inline SVGs, shields, graduation caps, generic icons, initials/monograms, placeholder images, or broken `<img>` icons.
- **Required fallback:** reserve a clean empty logo slot with the same dimensions so adjacent typography stays aligned with zero layout shift.

---

## 3. Language, Directionality & RTL Architecture

### 3.1 Root Document Attributes
```html
<html lang="ar" dir="rtl">
```
- **Arabic UI:** All labels, navigation, buttons, table headers, status badges, empty states, dialogs, toasts, validation messages, and chart legends in clear institutional Arabic.
- **Permitted Latin tokens (isolated, never translated):** system codes and names — `CCTV`, `ACS`, `PA/AV`, `FAS`, `UPS`, `BMS`, device model numbers (`S6730-H48X6C`), item codes, IP addresses, file names. Wrap them in bidi isolation:

```css
.bidi-ltr {
  direction: ltr;
  unicode-bidi: isolate;
  display: inline-block;
}
```

### 3.2 Logical CSS Properties (Mandatory)
Use `margin-inline-start/end`, `padding-inline-start/end`, `inset-inline-start/end`, `border-inline-start`, and `text-align: start` — never physical `left/right`.

### 3.3 Icon Mirroring
- **Mirror in RTL:** directional arrows, chevrons, back buttons, drawer-exit arrows.
- **Do NOT mirror:** checkmarks, clocks, search, upload/download arrows, warning triangles, camera/network/device glyphs.

---

## 4. Color System & CSS Tokens (Dorak's exact palette)

Declare these tokens exactly as Dorak does (Tailwind v4 `@theme` + CSS variables). The navy scale is the one implemented in Dorak on 2026-12-03 — do NOT revive the older `#122f4a / #1f4e79` navy.

```css
@theme {
  /* University navy — from the MNU emblem */
  --color-mnu-700: #04143b;   /* Primary navy: header, primary buttons, headings */
  --color-mnu-600: #061d56;   /* Hover / secondary navy surfaces */
  --color-mnu-500: #082773;   /* Interactive navy accents, links, chart series */
  --color-mnu-100: #a9c0f9;   /* Light navy tint: chart series, soft fills */
  --color-mnu-50:  #d1defc;   /* Lightest navy wash: selected rows, icon wells */

  /* Institutional gold */
  --color-mnu-gold: #d4af37;        /* Active underline, dock pill, highlights */
  --color-mnu-gold-light: #e6c65c;  /* Gold hover / gold text on navy */
  --color-mnu-gold-tint: #fbf6e0;   /* Soft gold wash: pending badges, callouts */

  --color-mnu-emerald: #10b981;

  --font-cairo: 'Cairo', sans-serif;
}

:root {
  /* Surfaces */
  --color-bg-app: #f4f7fa;          /* App canvas + header logo zone */
  --color-bg-app-end: #e9eef5;      /* Canvas gradient end (body only) */
  --color-surface: #ffffff;         /* Cards, tables, modals, inputs */
  --color-surface-muted: #f8fafc;   /* Table headers, metadata strips */

  /* Header */
  --glass-nav: rgba(4, 20, 59, 0.95); /* Dorak .glass-nav over navy */

  /* Typography */
  --color-text-primary: #0f172a;    /* Headings & body (slate-900) */
  --color-text-body: #1e293b;       /* Default cell/body text (slate-800) */
  --color-text-secondary: #475569;  /* Descriptions, metadata (slate-600) */
  --color-text-muted: #64748b;      /* Timestamps, hints (slate-500) */
  --color-text-on-navy: #ffffff;
  --color-text-on-gold: #04143b;    /* MANDATORY dark navy text on gold fills */

  /* Borders & focus */
  --color-border: #e2e8f0;
  --color-border-strong: #cbd5e1;
  --color-focus-ring: rgba(212, 175, 55, 0.45);

  /* Semantic feedback */
  --color-success-fg: #14532d;  --color-success-bg: #dcfce7;  --color-success-border: #86efac;  --color-success-solid: #15803d;
  --color-warning-fg: #78350f;  --color-warning-bg: #fef3c7;  --color-warning-border: #fcd34d;  --color-warning-solid: #b45309;
  --color-danger-fg:  #7f1d1d;  --color-danger-bg:  #fee2e2;  --color-danger-border:  #fca5a5;  --color-danger-solid:  #b91c1c;
  --color-info-fg: #04143b;     --color-info-bg: #dbeafe;     --color-info-border: #93c5fd;     --color-info-solid: #082773;
  --color-neutral-fg: #334155;  --color-neutral-bg: #f1f5f9;  --color-neutral-border: #cbd5e1;
}
```

### 4.1 Contrast Guardrails
- **Never white text on gold** (`#d4af37`): always pair gold fills with `--color-text-on-gold` (`#04143b`).
- On navy surfaces, small gold text uses `#e6c65c`; `#d4af37` is for underlines, pill fills, and graphic accents.
- **No dark-mode toggle.** One identity: light canvas, white cards, navy chrome — exactly like Dorak.

### 4.2 Glass Surfaces (from Dorak's stylesheet)
```css
.glass-card {
  background: rgba(255, 255, 255, 0.85);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.5);
  box-shadow: 0 10px 30px rgba(8, 39, 115, 0.08);
}
.glass-nav {
  background: rgba(4, 20, 59, 0.95);
  backdrop-filter: blur(10px);
}
body {
  font-family: var(--font-cairo);
  background: linear-gradient(135deg, #f4f7fa 0%, #e9eef5 100%);
  min-height: 100vh;
}
```

---

## 5. Typography (Cairo Only)

- **Exclusive typeface:** `'Cairo', sans-serif` everywhere — headings, tables, badges, charts, map labels, print reports. Load weights `400, 500, 600, 700, 800` with `font-display: swap`. Force `font-family: inherit` on `button/input/select/textarea` so system fonts never leak in.
- **`letter-spacing: 0` always** — letter-spacing severs Arabic ligatures.
- **Line height:** never below `1.35` on headings or `1.6` on body copy.
- **Tabular numerals:** `font-variant-numeric: tabular-nums;` on KPI numbers, counts, dates, quantities, and numeric table columns.

| Role | Desktop | Mobile (≤390px) | Weight | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `display-kpi` | 30px | 24px | 800 | Dashboard counters |
| `h1` Page title | 24px | 20px | 700 | Screen header |
| `h2` Card title | 18px | 17px | 700 | Card headers, modal titles |
| `h3` Sub-heading | 16px | 15px | 600 | Sub-sections, empty states |
| `body` | 15px | 14px | 400/500 | Prose, table cells |
| `body-sm` | 13px | 13px | 500 | Metadata, timestamps |
| `caption/badge` | 12px | 12px | 600/700 | Badges, dock labels |

> Mobile inputs render at `16px` minimum to prevent iOS auto-zoom on focus.

---

## 6. Spacing, Radius, Elevation & Breakpoints

```css
:root {
  --radius-sm: 6px;      /* Chips, checkboxes, code tags */
  --radius-md: 10px;     /* Buttons, inputs, dropdown items */
  --radius-lg: 14px;     /* Standard cards, KPI cards */
  --radius-xl: 18px;     /* Modals, bottom sheets */
  --radius-pill: 9999px; /* Badges, dock active pill */

  --shadow-card: 0 1px 3px rgba(4, 20, 59, 0.06), 0 1px 2px rgba(4, 20, 59, 0.04);
  --shadow-card-hover: 0 6px 16px rgba(4, 20, 59, 0.09);
  --shadow-topbar: 0 2px 8px rgba(4, 20, 59, 0.18);
  --shadow-dock: 0 -2px 12px rgba(4, 20, 59, 0.22);
  --shadow-modal: 0 20px 40px rgba(4, 20, 59, 0.24);
}
```

- **Breakpoints:** compact mobile `360px` (verify 360×740) · standard mobile `390px` (verify 390×844) · tablet `768px` · desktop shell switch `1024px` · wide `1280px`.
- **Container:** max `1360px` centred; `padding-inline: 24px` desktop, `16px` at 390px, `12px` at 360px.
- **Scrollbar (Dorak style):** `6px` thin, track `#f1f1f1`, thumb navy, radius `10px`.

---

## 7. Application Shell & Navigation (Dorak's shell, adapted)

### 7.1 Desktop Header (≥1024px) — Direction A, as shipped in Dorak
- Sticky navy bar, height `80px`, `.glass-nav` background, containing:
  - **Inline-start:** light logo zone (`#f4f7fa`) holding the complete lockup at `64px` height.
  - **Centre:** **text-only nav links** (no icon boxes, no filled pills). Inactive: `rgba(255,255,255,0.82)`, Cairo 600, 15px, padding `8px 14px`. **Active: white text + gold underline bar (`3px solid #d4af37`)**. All links must fit **one row** at both `1440px` and `1280px` — shorten labels before wrapping.
  - **Inline-end:** ghost notification bell (transparent, white icon) with the unread count as a **rose pill badge**; then the user block showing **avatar photo (or initials) + user name** (the role label lives inside the profile page, not the header).
- Suggested nav for this platform: `الرئيسية` · `المباني` · `الأنظمة` · `الاستلام والفحص` · `المعوقات` · `الأجهزة والمعدات` · `جاهزية التحول الرقمي` · `الخرائط والمستندات` · `التقارير`.

### 7.2 Mobile Shell (<1024px)
- **Top bar:** sticky, `60px`, navy, lockup at `44px` on its light zone + current screen title + bell/avatar (`44×44px` targets).
- **Bottom dock:** fixed navy bar (`#04143b`), 4–5 destinations max, extra sections under `المزيد` overflow — exactly Dorak's pattern. Suggested: `الرئيسية` · `الأنظمة` · `فحصي` (my inspections) · `المعوقات` · `المزيد`.
  - Inactive item: icon 20px + one-line label 11–12px Cairo 600 in `rgba(255,255,255,0.72)`, min tap area `44×44px`.
  - **Active item: gold pill** (`#d4af37`, radius pill) with navy (`#04143b`) icon + label in Cairo 700.
  - Page content must carry `padding-bottom: calc(80px + env(safe-area-inset-bottom))` so nothing hides behind the dock.

### 7.3 Cards
- White `.card`: `background #ffffff`, `border 1px solid #e2e8f0`, `radius 14px`, `--shadow-card`; padding `20px 24px` desktop, `16px` at 390px, `14px` at 360px.
- **Forbidden:** coloured top strips on cards/KPIs, gradient card headers, drop-shadow stacking. Accent, when needed, is a `4px border-inline-start` in navy or gold only.

---

## 8. Buttons & Actions

| Variant | Background | Text | Border | Hover | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Primary (Navy) | `#04143b` | `#ffffff` | `#04143b` | `#061d56` | Save, create, submit inspection |
| Accent CTA (Gold) | `#d4af37` | `#04143b` (700) | `#d4af37` | `#e6c65c` | Final handover approval, hero CTA |
| Secondary (Outline) | `#ffffff` | `#04143b` (600) | `#cbd5e1` | bg `#f4f7fa` | Cancel, filters, download |
| Ghost | transparent | `#04143b` | none | bg `#d1defc` | Row actions, header links |
| Danger | `#b91c1c` | `#ffffff` | `#b91c1c` | `#991b1b` | Delete, reject, close as failed |

- Height `42px` desktop / `44px` mobile, `padding-inline 16px`, radius `10px`, Cairo 600, 14px. Disabled: `opacity .55`.

---

## 9. Status Badges — This Platform's Complete Matrices

Badge anatomy (all matrices): `inline-flex, gap 6px, height 26px, padding-inline 10px, radius pill, 12px, weight 700, nowrap, 1px border` + leading `6px` dot in the solid colour. **Never invent ad-hoc colours — map every new state to a row below.**

### 9.1 Handover-Point Inspection Result (نتيجة فحص نقطة الاستلام)
| Key | Arabic label | Background | Text | Border | Dot |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `passed` | **ناجح** | `#dcfce7` | `#14532d` | `#86efac` | `#15803d` |
| `blocked` | **معوق** | `#fee2e2` | `#7f1d1d` | `#fca5a5` | `#dc2626` |
| `not_testable` | **غير قابل للفحص** | `#fef3c7` | `#78350f` | `#fcd34d` | `#b45309` |
| `pending` | **لم يُفحص بعد** | `#f1f5f9` | `#334155` | `#cbd5e1` | `#64748b` |

#### 9.1b Room Smart-Readiness Attribute State (حالة تجهيز القاعة — ملحق بالجدول 9.1)
| Key | Arabic label | Background | Text | Border | Dot |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `operating` | **متوفر ويعمل** | `#dcfce7` | `#14532d` | `#86efac` | `#15803d` |
| `installed_inactive` | **مركب غير مفعل** | `#fef3c7` | `#78350f` | `#fcd34d` | `#b45309` |
| `manual_only` | **يدوي/تقليدي** | `#dbeafe` | `#04143b` | `#93c5fd` | `#082773` |
| `not_installed` | **غير متوفر** | `#fee2e2` | `#7f1d1d` | `#fca5a5` | `#dc2626` |
| `unknown` | **غير معروف** | `#f1f5f9` | `#334155` | `#cbd5e1` | `#64748b` |

> `unknown` (`غير معروف`) renders using the neutral badge token family (for unrecorded/blank survey cells) and MUST be excluded from negative gap rollups (e.g. rooms lacking Wi-Fi).

### 9.2 Obstacle / Issue Lifecycle (المعوقات)
| Key | Arabic label | Background | Text | Border | Dot |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `open` | **مفتوح** | `#fee2e2` | `#7f1d1d` | `#fca5a5` | `#dc2626` |
| `conflict_review` | **قيد مراجعة التعارض** | `#fef3c7` | `#78350f` | `#fcd34d` | `#b45309` |
| `in_progress` | **قيد الإصلاح** | `#fef3c7` | `#78350f` | `#fcd34d` | `#b45309` |
| `awaiting_retest` | **بانتظار إعادة الفحص** | `#dbeafe` | `#04143b` | `#93c5fd` | `#082773` |
| `overdue` | **متجاوز للموعد** | `#7f1d1d` | `#ffffff` | `#7f1d1d` | `#fca5a5` |
| `closed` | **مغلق** | `#dcfce7` | `#14532d` | `#86efac` | `#15803d` |

**Severity chips (شدة المعوق):** `حرجة` danger solid · `عالية` warning solid · `متوسطة` warning tint · `منخفضة` neutral tint.

### 9.3 Equipment / Delivery Status (حالة الأجهزة — from the university inventory sheet)
| Key | Arabic label | Token family |
| :--- | :--- | :--- |
| `not_delivered` | **لم يُسلّم** | danger |
| `delivered_not_installed` | **سُلّم ولم يُركّب** | warning |
| `delivered_not_approved` | **سُلّم ولم يُعتمد** | warning tint |
| `partially_operating` | **يعمل جزئياً** | info |
| `operating` | **يعمل** | success |
| `license_expired` *(derived overlay)* | **ترخيص منتهٍ** | danger tint |

> **`license_expired` overlay rule:** `isLicenseExpired` (`warrantyOrLicenseExpiry < today`) is a **derived flag**, never stored over the item's operational `status`. The Category × Status Summary matrix counts the 5 stored operational statuses and displays expired licences as a separate overlay count alongside the `ترخيص منتهٍ` danger-tint badge.

### 9.4 Digital-Readiness Checklist Response (بنود جاهزية التحول الرقمي)
| Key | Arabic label | Token family |
| :--- | :--- | :--- |
| `yes` | **متحقق** | success |
| `partially` | **جزئياً** | warning |
| `no` | **غير متحقق** | danger |
| `na` | **لا ينطبق** | neutral |
| `unanswered` | **بدون إجابة** | neutral dashed border |

---

## 10. Platform Components

### 10.1 KPI Cards
White card (Section 7.3), icon well `44×44px radius 12px` (`#d1defc` bg + navy icon, or gold tint + navy icon), label (Cairo 600, 14px, `#475569`), value (`display-kpi`, tabular-nums), one sub-line (e.g. `+٥ نقاط هذا الأسبوع`). Grid: 4 cols ≥1280px, 2 cols 768–1279px, 2 compact cols (or 1) on mobile. **No top colour strips.**

### 10.2 Building × System Progress Matrix (مصفوفة التقدم)
The dashboard centrepiece: rows = buildings, columns = systems (`CCTV`, `ACS`, `FAS`, `UPS`, `BMS`, `PA/AV`, التليفون، الشبكة والداتا سنتر).
- Each cell: percentage (tabular-nums) + thin progress bar (`6px`, track `#e2e8f0`, fill by state: success ≥100%, navy 50–99%, gold 1–49%, danger when blocked points exist).
- Cell tap → filtered handover points for that building × system.
- Desktop: full table inside a white card. Mobile: the matrix becomes **one card per building** with system rows inside — never a squished table, never page-level horizontal scroll.

### 10.3 Progress Bars (أشرطة التقدم)
Track `#e2e8f0`, height `8px` (cards) / `6px` (matrix cells), radius pill. Fill: navy `#04143b` default, gold `#d4af37` for "in progress" highlights, success green only at completion. Always paired with a numeric % label — colour alone never carries the meaning.

### 10.4 Data Tables & Mobile Cards
- Desktop table in a padding-0 white card: header row `#f8fafc` bg, `2px` bottom border, Cairo 700 13px navy text; body rows `1px #e2e8f0` dividers, hover `#f4f7fa`, selected `#d1defc`; codes/models/IPs in `.bidi-ltr` + tabular-nums; footer pagination with Arabic counts.
- Mobile (<768px): each record becomes a stacked white card — header row (code chip + status badge), title (Cairo 700, max 2 lines), 2-column metadata grid (المبنى / النظام / الموقع / المسؤول), action strip with `44px` targets. Dense matrices only may scroll horizontally **inside** their card.

### 10.5 Field Inspection Flow (الفحص الميداني)
Designed for a phone in one hand, on-site:
- My-tasks list grouped by building; each point is a large card: location, system, description, assigned inspector.
- Result selection = **three large segmented buttons** (`ناجح` success / `معوق` danger / `غير قابل للفحص` warning), min height `52px`.
- Choosing `معوق` expands the obstacle form inline (type, description, severity, photos) — required before saving.
- Photo evidence: thumbnail grid, tap to enlarge; upload states (progress / error / retry) per Section 10.7.
- **Offline:** unsynced inspections show a persistent neutral banner (`وضع عدم الاتصال — تُحفظ النتائج على الجهاز وتُزامَن تلقائياً`) with a pending-sync count badge; sync success confirms with a toast.

### 10.6 Maps & Documents (الخرائط والمستندات)
- Building/floor plan viewer: image or PDF plan inside a white card, pinch-zoom on mobile, system filter chips above it (`الكل / CCTV / ACS / FAS …`) toggling point markers on the plan.
- Point marker: `28px` navy circle with white system glyph; blocked points get a danger ring + count badge. Marker tap → bottom sheet with point summary + «فتح نقطة الاستلام».
- Documents list (drawings, manuals, licences, certificates): file rows per Section 10.7 with type badge (`PDF` danger tint, `DWG` info tint, `XLSX` success tint), version pill, and authenticated download only.

### 10.7 File Upload Zones & File Rows
- Idle dropzone: `#f8fafc` bg, `2px dashed #cbd5e1`, radius `14px`, centred navy icon well + prompt + constraints line (allowed types + max size). Drag/tap-active: gold border + gold-tint bg. Error: danger border + `#fef2f2` bg + Arabic message + retry.
- File row: white, `1px #e2e8f0`, radius `10px`; type badge `36×36px`; filename `.bidi-ltr` truncating with ellipsis (never stretching the card); size + actions with `44px` mobile targets.

### 10.8 Audit Timeline (سجل النشاط)
Vertical RTL timeline: rail `2px #cbd5e1` on inline-start; nodes `32px` circles — latest = navy fill + gold ring, success = green tint, blocked/rejected = red tint, standard = white + navy border. Body: action title (Cairo 700) + timestamp (tabular-nums, muted) + actor + role; note callouts `#f8fafc` with `3px border-inline-start` gold (danger for rejection reasons).

### 10.9 Forms, Modals, Feedback
- Inputs: `44px`, white, `1px solid #cbd5e1`, radius `10px`, label above (Cairo 600, 14px), required `*` in danger; focus = navy border + gold focus ring.
- Modals: backdrop `rgba(4,20,59,0.55)` + blur 2px; desktop centred card (max `560px`, radius `18px`); mobile = bottom sheet (radius `18px 18px 0 0`, sticky footer, safe-area padding).
- Loading: skeleton shimmer matching the real layout (never a bare text spinner page). Empty states: centred in a white card, navy icon well, clear Arabic heading + subtext + navy CTA when actionable.

### 10.10 Charts
Inside white cards with Arabic titles and empty-state fallback. Series order: `#04143b` → `#d4af37` → `#082773` → `#e6c65c` → `#a9c0f9` → `#94a3b8`. Status distributions use the semantic tokens of Section 9. Cairo on every axis/legend/tooltip; dashed `#e2e8f0` gridlines; Y-axis on the right for RTL; legends below the chart on mobile.

### 10.11 Print & Reports (التقارير الرسمية)
Daily / obstacle / final-handover reports print on A4 with: lockup masthead (same light-zone rule), navy section headings, gold hairline divider, tables per Section 10.4, and signature block. Excel exports: header row fill = navy `#04143B` with white bold Cairo text (Dorak's export rule).

---

## 11. Mandatory Viewport Verification (390×844 & 360×740)

Every screen, modal, form, state, and the map viewer MUST be verified at desktop (`1440×900`, `1280×800`) AND both mobile viewports before a UI task is called done. Screenshots must be **real phone-screen shots (390×844), never full-page strips**.

A screen FAILS if any of these occur:
- [ ] Horizontal overflow at any viewport (`scrollWidth > clientWidth`).
- [ ] Logo rule broken (invented/substituted logo, lockup on navy without light zone, symbol used as site logo).
- [ ] Palette drift (old navy `#122f4a`/`#1f4e79` anywhere; white text on gold; coloured KPI top strips).
- [ ] Header nav wraps to two rows at 1280px, or dock items clip/wrap at 360px.
- [ ] Any touch target under `44×44px` on mobile; content hidden behind the dock.
- [ ] Long Arabic titles, device models, or file names stretch a card beyond 360px instead of wrapping/truncating.
- [ ] Status colours outside Section 9 matrices; progress shown by colour without a numeric label.
- [ ] Non-Cairo font or `letter-spacing ≠ 0` anywhere in Arabic UI.
