# Reference Data Index — Mansoura National University (MNU)

This directory contains all official source documents, checklists, equipment inventories, building room surveys, and brand assets provided for the **Low-Current Systems & Digital Transformation Platform (منصة أنظمة التيار الخفيف والتحول الرقمي — جامعة المنصورة الأهلية)**.

---

## 1. `brand/`
- **`mnu-emblem.png`** *(Original: `Mansoura National University Emblem.png`)*
  - Official circular emblem of Mansoura National University. Copy into `client/public/` during setup and render inside the `#f4f7fa` light logo zone in the header and print mastheads per `DESIGN.md`, and use for the browser favicon.

---

## 2. `specs-and-checklists/`
1. **`low-current-handover-proposal.docx`** *(Original: `نظام تتبع استلام أنظمة التيار الخفيف في الحرم الجامعي .docx`)*
   - Initial functional specification for handover-point tracking across buildings and low-current systems (`CCTV`, `ACS`, `PA/AV`, `FAS`, `UPS`, `BMS`, `Telephone`), mobile field inspection (including offline sync), obstacle/snag lifecycle, progress matrix, and daily/obstacle/final handover reports. Note: Contractor login is marked `(اختياري)` and excluded from user login roles (contractors are tracked as reference vendor entities).
2. **`equipment-status-inventory-v2.xlsx`** & **`equipment-status-inventory-v2-signed.pdf`** *(Original: `National University- Equipment Status Inventory v2- Mansoura National University.xlsx/.pdf`)*
   - Official MOHESR Smart University Tier-1 Equipment & Items Survey:
     - `University Profile` sheet: Mansoura National University metadata.
     - `Equipment Data` sheet:
       - **Section A:** Data Center Readiness (Electromechanical) — 7 systems (`Internet Connectivity`, `Precision Cooling`, `Fire Detection & Suppression`, `UPS`, `Power`, `Raised Floor`, `Access Control`).
       - **Section B:** Equipment Inventory — 33 rows covering `Data Center` active/passive gear (42U Racks, Routers, Switches, Palo Alto Firewalls, iMaster NCE, Dell Servers, Storage) and `مبنى علوم انسانيه` (Humanities Building: Dome/Bullet/PTZ IP Cameras, DESFire Readers, Magnetic Locks, Push Buttons, Door Sensors, IP-Access Control panels) supplied by `Teletech`.
       - **Known spreadsheet data quirk to normalize during seed:** Rows 38–48 put `مبنى علوم انسانيه` in the `Category` column (or `Item Code` on rows 45–48, shifting columns left by 1!) and used raw `Delivered` status instead of the validation enum (`Not delivered`, `Delivered but not installed`, `Delivered but not approved`, `Partially Operating`, `License expired`, `Other`), causing the `Summary` sheet formulas to evaluate to `0`. The seed script MUST normalize these rows properly!
     - `Summary` sheet: Category × Status analytical matrix + DC electromechanical summary.
3. **`digital-readiness-checklist-v2.docx`** & **`digital-readiness-checklist-v2-signed.pdf`** *(Original: `National Universities Digital Readiness Checklist V2-Mansoura National University.docx/.pdf`)*
   - Official MOHESR Tier-1 Digital Readiness Checklist covering University Information + all **6 Sections** (`CV-*`, `CB-*`, `NS-*`, `I-*`, `S-*`, `N-*`, `SR-*`, `P-*`, `D-*`, `PS-*`, `AP-*`, `AI-*`, `C-*`, `SOC-*`, `DI-*`, `G-*`, `LEG-*`), current MNU responses, Tier-1 reference benchmarks (bilingual EN/AR), and General Notes (Strengths, Key Gaps/Risks, Priority Actions, Comments).

---

## 3. `buildings-survey/` (Canonical Room-by-Room Smart & Low-Current Surveys)
Room-by-room inventory of halls, lecture theatres, labs, clinics, offices, and control rooms across campus buildings, documenting **22 technical/smart/low-current columns** per space (`شاشة تفاعلية`, `داتاشو/بروجكتور`, `كاميرا`, `نظام صوت`, `ستائر كهربائية`, `نظام غياب آلي`, `أبواب إلكترونية`, `كمبيوتر المحاضر`, `وحدة راك`, `شاشة تليفزيون`, `واي فاي`, `Smart Board`, `منصة تحكم مركزية`, `إمكانية البث المباشر`, `شاحن سلكي/لاسلكي`, `نظام تسجيل المحاضرات`, `قارئ باركود`, `منصة تفاعلية للطلاب`, `سبورة رقمية سحابية`, `نظام إدارة الطاقة`, `كاميرا 360 درجة`, `ملاحظات`):

1. **`building-A-pharmacy-business.xlsx`** *(Original: `A صيدلة.xlsx`, 47 spaces)*
   - **Building A (مبنى A — كلية الصيدلة وكلية الاقتصاد والعلوم الإدارية)**: Ground, 1st, 2nd, 3rd floors (`A004`–`A3xx`), including Virtual Pharmacy (`الصيدلية الافتراضية`), computer labs (`31 جهاز i7`), classrooms, lecture halls (`160` students), control rooms, offices, Lenovo Zero Clients (`جهاز لينوفو صفري`), and `86"` smart interactive screens.
2. **`building-C-D-nursing.xlsx`** *(Original: `C تمريض.xlsx`, 25 spaces)*
   - **Building C (مبنى C — كلية التمريض)** (`C003`–`C220`) + **Building D (مبنى D — معامل مهارات التمريض)** (`D111`, `D112`): offices, nursing skill labs, anatomy lab, library, lecture theatres (`150` students), Thin Clients, wall projectors, sound systems, racks, Orange Wi-Fi, plus column `AA` notes documenting black/color printers and copiers (`يوجد طابعة اسود`, `طابعة الوان`, `ماكينة تصوير`).
3. **`building-E-health-sciences.xlsx`** *(Original: `E علوم صحية.xlsx`, 55 spaces)*
   - **Building E (مبنى E — كلية تكنولوجيا العلوم الصحية التطبيقية)** (`E003`–`E3xx`, floors `0, 1, 2, 3`): offices, computer lab, labs, classrooms, lecture halls, card-based electronic doors (`نعم (بطاقة)` vs `لا (مقفل عادي)`), `All-in-One` & `Thin Client` PCs, cameras, sound systems, racks, Wi-Fi.
4. **`building-F-dentistry.xlsx`** *(Original: `F أسنان.xlsx`, 65 spaces)*
   - **Building F (مبنى F — كلية طب الأسنان)** (`F003`–`F4xx`, floors `1, 2, 3, 4`): rooms, dental clinics (`عيادة` 32 students), X-ray rooms (`غرفة أشعة`), sterilization rooms/labs (`غرفة/معمل تعقيم`), simulation labs (`معمل محاكاة`), computer labs, lecture theatres (`180` students).
   - **Column shift note for parser/seed:** Unlike the other 4 files, `building-F-dentistry.xlsx` omits `اسم القاعة/المعمل` (`C1` is `النوع`, `D1` is `السعة/المساحة`) and splits `داتاشو` (`F1`) and `بروجكتور` (`G1`), reconverging at `H1: كاميرا` through `AA1: ملاحظات`.
5. **`building-G-medicine.xlsx`** *(Original: `G طب.xlsx`, 41 spaces)*
   - **Building G (مبنى G — كلية الطب البشري)** (`G017`–`G3xx`, Ground, 1st, 2nd, 3rd upper floors): classrooms, labs, large lecture theatres (`148`–`168` students), motorized curtains (`ستائر كهربائية: نعم`), electronic doors installed but inactive (`أبواب إلكترونية: غير مفعلة` — important snag/readiness status!), `Smart Board`, live streaming (`Zoom/Teams`), wired/wireless chargers, and lecture capture (`نظام تسجيل المحاضرات`).
   - **Merged-cell note for parser/seed:** Column `A` (`الدور`) is only populated on the first row of each floor block (`الارضي`, `الاول علوي`, `الثاني علوي`, `الثالث علوي`); carry forward the last non-empty floor value when reading subsequent rows!

---

## 4. `duplicates-archive/` (DO NOT Import in Seed — Archived Copies Only)
Kept solely for historical completeness; skip during automated database seeding to avoid duplicate records:
- `nursing-C-D-alt.xlsx` *(Original: `, Dكلية التمريض مبنى C.xlsx` — identical to `building-C-D-nursing.xlsx`)*
- `building-G-unprefixed-template-named-A.xlsx` *(Original: `حصر القاعات والمدرجات والمعامل- مبنى A.xlsx` — identical 41 rows to `building-G-medicine.xlsx` without the `G` room prefix)*
- `building-E-with-3-sample-rows.xlsx` *(Original: `مبنى E.xlsx` — identical to `building-E-health-sciences.xlsx` plus 3 template example rows at top)*
- `digital-readiness-checklist-v2-copy.docx` & `equipment-status-inventory-v2-copy.xlsx` *(Exact byte-for-byte `(1)` duplicates)*
