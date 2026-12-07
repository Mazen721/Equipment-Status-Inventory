import ExcelJS from 'exceljs';
import type { EquipmentStatus, MohesrEquipmentCategory } from 'shared';
import { computeDcHasIssue } from '../models/dc-readiness-item.model.js';

// MOHESR equipment workbook parser (research §4.5). Cells are addressed
// strictly by column letter because rows 45–48 omit the empty column-A cell
// in the sheet XML. Section B categories and system links are keyed by the
// exact source row number (16..48) — never by fuzzy text matching.
export interface ParsedDcReadinessItem {
  systemKey: string;
  nameEn: string;
  nameAr: string;
  description: string;
  status: EquipmentStatus;
  rawSourceStatus?: string;
  hasIssue: boolean;
  notesFlagBlocker: boolean;
  responsibleVendorCode: string | null;
  expectedDate: Date | null;
  rawExpectedDateNote?: string;
  notes: string;
}

export interface ParsedEquipmentItem {
  seedKey: string;
  itemCode: string;
  mohesrCategory: MohesrEquipmentCategory;
  buildingCode: string;
  systemCode: string;
  description: string;
  quantity: number;
  rackTotalU?: number;
  proposedDeliveryDate: Date | null;
  currentExpectedDate: Date | null;
  status: EquipmentStatus;
  rawSourceStatus?: string;
  responsibleVendorCode: string | null;
  notes: string;
  sourceRowNumber: number;
}

export interface ParsedEquipmentResult {
  dcItems: ParsedDcReadinessItem[];
  equipmentItems: ParsedEquipmentItem[];
  warnings: string[];
}

export const DC_SYSTEM_KEYS: Record<string, { systemKey: string; nameAr: string }> = {
  'Internet Connectivity': { systemKey: 'internet_connectivity', nameAr: 'الاتصال بالإنترنت' },
  'Precision Cooling (DC AC Units)': { systemKey: 'precision_cooling', nameAr: 'التبريد الدقيق (وحدات تكييف مركز البيانات)' },
  'Fire Detection & Suppression': { systemKey: 'fire_suppression', nameAr: 'كشف وإخماد الحريق' },
  UPS: { systemKey: 'ups', nameAr: 'وحدات الطاقة غير المنقطعة UPS' },
  'Power (Generator / ATS / Main DC)': { systemKey: 'power_generator_ats', nameAr: 'الطاقة (المولد / ATS / التغذية الرئيسية لمركز البيانات)' },
  'Raised Floor': { systemKey: 'raised_floor', nameAr: 'الأرضية المرتفعة' },
  'Access Control (DC Room)': { systemKey: 'dc_access_control', nameAr: 'التحكم في دخول غرفة مركز البيانات' },
};

// research §4.5 explicit row-by-row assignment for all 33 Section B rows.
export const SECTION_B_ROW_META: Record<
  number,
  { slug: string; category: MohesrEquipmentCategory; systemCode: string }
> = {
  16: { slug: 'rack-42u', category: 'passive_infrastructure', systemCode: 'RACKS' },
  17: { slug: 'router-ar6280', category: 'active_equipment', systemCode: 'SWITCHES' },
  18: { slug: 'dmz-s5731-s24t4x', category: 'active_equipment', systemCode: 'SWITCHES' },
  19: { slug: 'wlc-s-wlan-airengine-9700-m1', category: 'active_equipment', systemCode: 'WIFI' },
  20: { slug: 'fusion-sw-s-d-s6730-h48x6c', category: 'active_equipment', systemCode: 'SWITCHES' },
  21: { slug: 'core-data-standby-s12700e-4', category: 'active_equipment', systemCode: 'SWITCHES' },
  22: { slug: 'fusion-sw-lc-s6730-h48x6c', category: 'active_equipment', systemCode: 'SWITCHES' },
  23: { slug: 'spine-data-lc-ce8850-64cq-ei', category: 'active_equipment', systemCode: 'SWITCHES' },
  24: { slug: 'palo-alto-pan-pa-5450-ac-sys', category: 'active_equipment', systemCode: 'SECURITY_APPLIANCES' },
  25: { slug: 'copper-leaf-sw-m', category: 'active_equipment', systemCode: 'SWITCHES' },
  26: { slug: 'fiber-leaf-sw-m', category: 'active_equipment', systemCode: 'SWITCHES' },
  27: { slug: 'imaster-nce-campus-1', category: 'active_equipment', systemCode: 'NETWORK_DC' },
  28: { slug: 'imaster-nce-campus-inshight-1', category: 'active_equipment', systemCode: 'NETWORK_DC' },
  29: { slug: 'imaster-nce-fabric-2', category: 'active_equipment', systemCode: 'NETWORK_DC' },
  30: { slug: 'imaster-nce-fabric-inshight-2', category: 'active_equipment', systemCode: 'NETWORK_DC' },
  31: { slug: 'f-sw-tor-s5248', category: 'active_equipment', systemCode: 'SWITCHES' },
  32: { slug: 'f-sw-tor-s4128f', category: 'active_equipment', systemCode: 'SWITCHES' },
  33: { slug: 'dell-server-570', category: 'active_equipment', systemCode: 'SERVERS_STORAGE' },
  34: { slug: 'dell-server-560', category: 'active_equipment', systemCode: 'SERVERS_STORAGE' },
  35: { slug: 'dell-server-740', category: 'active_equipment', systemCode: 'SERVERS_STORAGE' },
  36: { slug: 'dell-server-dd6400', category: 'active_equipment', systemCode: 'SERVERS_STORAGE' },
  37: { slug: 'disk-enclosure-es40-shelf-12g-15x8tb-sas-field-dd6400', category: 'active_equipment', systemCode: 'SERVERS_STORAGE' },
  38: { slug: 'dome-2mp-ip-qnv-6072r1', category: 'av_security', systemCode: 'CCTV' },
  39: { slug: 'bullet-2mp-ip-qno-6072r1', category: 'av_security', systemCode: 'CCTV' },
  40: { slug: 'ptz-2mp-ip-xnp-6371rh', category: 'av_security', systemCode: 'CCTV' },
  41: { slug: 'mhz-desfire-ev2-reader', category: 'av_security', systemCode: 'ACS' },
  42: { slug: 'magnetic-lock', category: 'av_security', systemCode: 'ACS' },
  43: { slug: 'push-button', category: 'av_security', systemCode: 'ACS' },
  44: { slug: 'door-sensor', category: 'av_security', systemCode: 'ACS' },
  45: { slug: 'ip-access-control', category: 'av_security', systemCode: 'ACS' },
  46: { slug: 'acs-2-reader-controller', category: 'av_security', systemCode: 'ACS' },
  47: { slug: 'acs-8in-8out-io-controller', category: 'av_security', systemCode: 'ACS' },
  48: { slug: 'access-cable-outlet', category: 'passive_infrastructure', systemCode: 'CABLING_DUCTS' },
};

export const PLACEHOLDER_RESPONSIBLE_PARTY = 'اسم الجهة او المقاول';
const PLACEHOLDER_EXPECTED_DATE = '00-00-2026';

export const SECTION_B_STATUS_VOCABULARY: Record<string, EquipmentStatus> = {
  delivered: 'delivered_not_approved',
  'not delivered': 'not_delivered',
  'delivered but not installed': 'delivered_not_installed',
  'delivered but not approved': 'delivered_not_approved',
  'partially operating': 'partially_operating',
  operating: 'operating',
  'يعمل': 'operating',
};

export function normalizeCellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) return '';
  if (typeof value === 'object') return '';
  return String(value).normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function cellTextByLetter(row: ExcelJS.Row, columnLetter: string): string {
  return normalizeCellText(row.getCell(columnLetter).value);
}

/** Excel serial 44727 → 2022-06-15; '15-06-2022' strings; Date cells. */
export function parseWorkbookDate(value: ExcelJS.CellValue): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'number') {
    // Excel epoch 1899-12-30 UTC.
    return new Date(Math.round((value - 25569) * 86_400_000));
  }
  const text = normalizeCellText(value);
  const dmy = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmy) {
    return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** One Section A row (5–11); null when the system name is not canonical. */
export function parseDcReadinessRow(row: ExcelJS.Row): ParsedDcReadinessItem | null {
  const nameEn = cellTextByLetter(row, 'A') || cellTextByLetter(row, 'B');
  const meta = DC_SYSTEM_KEYS[nameEn];
  if (meta == null) return null;
  const rawStatus = cellTextByLetter(row, 'D');
  const status: EquipmentStatus =
    rawStatus === 'Connected' || rawStatus === 'Installed'
      ? 'operating'
      : rawStatus === 'Partially Installed'
        ? 'partially_operating'
        : 'not_delivered';
  const responsibleRaw = cellTextByLetter(row, 'G');
  const expectedRaw = cellTextByLetter(row, 'H');
  const notesFlagBlocker = false;
  return {
    systemKey: meta.systemKey,
    nameEn,
    nameAr: meta.nameAr,
    description: cellTextByLetter(row, 'C'),
    status,
    rawSourceStatus: rawStatus === '' ? undefined : rawStatus,
    hasIssue: computeDcHasIssue(status, notesFlagBlocker),
    notesFlagBlocker,
    // The placeholder header text is NOT a vendor (research §4.5 guard).
    responsibleVendorCode:
      responsibleRaw === '' || responsibleRaw === PLACEHOLDER_RESPONSIBLE_PARTY
        ? null
        : responsibleRaw.toUpperCase(),
    expectedDate: expectedRaw === PLACEHOLDER_EXPECTED_DATE ? null : parseWorkbookDate(row.getCell('H').value),
    rawExpectedDateNote: expectedRaw === '' ? undefined : expectedRaw,
    notes: cellTextByLetter(row, 'I'),
  };
}

function parseSectionA(worksheet: ExcelJS.Worksheet, warnings: string[]): ParsedDcReadinessItem[] {
  const items: ParsedDcReadinessItem[] = [];
  for (let rowNumber = 5; rowNumber <= 11; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const parsed = parseDcReadinessRow(row);
    if (parsed == null) {
      const nameEn = cellTextByLetter(row, 'A') || cellTextByLetter(row, 'B');
      warnings.push(`Section A الصف ${rowNumber}: نظام غير معروف "${nameEn}" — تم تخطيه`);
      continue;
    }
    items.push(parsed);
  }
  return items;
}

/**
 * One Section B row (16–48). Throws an Arabic error on any row-shape
 * violation (research §4.5 loud validation); the seed lets it fail the run,
 * the importer catches it per row and reports it in rowErrors.
 */
export function parseSectionBRow(
  row: ExcelJS.Row,
  rowNumber: number,
  sequenceByBuilding: Record<string, number>,
): ParsedEquipmentItem {
  const meta = SECTION_B_ROW_META[rowNumber];
  if (meta == null) {
    throw new Error(`صف الأجهزة ${rowNumber} خارج نطاق الصفوف المعتمدة (16–48)`);
  }
  const buildingLabel = cellTextByLetter(row, 'B');
  const buildingCode = buildingLabel === 'Data Center' ? 'DC' : 'B';
  const description = cellTextByLetter(row, 'C');
  const quantityValue = row.getCell('E').value;
  const quantity = typeof quantityValue === 'number' ? quantityValue : Number(quantityValue);
  const rawStatus = cellTextByLetter(row, 'F');
  const status = SECTION_B_STATUS_VOCABULARY[rawStatus.toLowerCase()];
  if (description === '' || !Number.isInteger(quantity) || quantity < 1 || status == null) {
    throw new Error(
      `صف الأجهزة ${rowNumber} غير مكتمل الشكل: الوصف="${description}" الكمية="${String(quantityValue)}" الحالة="${rawStatus}"`,
    );
  }
  sequenceByBuilding[buildingCode] = (sequenceByBuilding[buildingCode] ?? 0) + 1;
  const expectedRaw = cellTextByLetter(row, 'H');
  const responsibleRaw = cellTextByLetter(row, 'G');
  const explicitItemCode = cellTextByLetter(row, 'A');
  return {
    seedKey: `${buildingCode}:${meta.slug}:r${rowNumber}`,
    itemCode:
      explicitItemCode !== ''
        ? explicitItemCode
        : `EQ-${buildingCode}-${String(sequenceByBuilding[buildingCode]).padStart(3, '0')}`,
    mohesrCategory: meta.category,
    buildingCode,
    systemCode: meta.systemCode,
    description,
    quantity,
    rackTotalU: rowNumber === 16 ? 42 : undefined,
    proposedDeliveryDate: parseWorkbookDate(row.getCell('D').value),
    currentExpectedDate:
      expectedRaw === PLACEHOLDER_EXPECTED_DATE ? null : parseWorkbookDate(row.getCell('H').value),
    status,
    rawSourceStatus: rawStatus,
    responsibleVendorCode:
      responsibleRaw === '' || responsibleRaw === PLACEHOLDER_RESPONSIBLE_PARTY
        ? null
        : responsibleRaw.toUpperCase(),
    notes: cellTextByLetter(row, 'I'),
    sourceRowNumber: rowNumber,
  };
}

function parseSectionB(worksheet: ExcelJS.Worksheet): ParsedEquipmentItem[] {
  const items: ParsedEquipmentItem[] = [];
  const sequenceByBuilding: Record<string, number> = {};
  for (let rowNumber = 16; rowNumber <= 48; rowNumber += 1) {
    items.push(parseSectionBRow(worksheet.getRow(rowNumber), rowNumber, sequenceByBuilding));
  }
  return items;
}

export async function parseEquipmentWorkbook(
  equipmentFilePath: string,
): Promise<ParsedEquipmentResult> {
  const warnings: string[] = [];
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(equipmentFilePath);
  const worksheet = workbook.getWorksheet('Equipment Data') ?? workbook.worksheets[0];
  if (worksheet == null) {
    throw new Error('ملف جرد الأجهزة لا يحتوي على ورقة "Equipment Data"');
  }
  return {
    dcItems: parseSectionA(worksheet, warnings),
    equipmentItems: parseSectionB(worksheet),
    warnings,
  };
}

/** The worksheet the seed and the importer both read (same official layout). */
export function equipmentWorksheetOf(workbook: ExcelJS.Workbook): ExcelJS.Worksheet | null {
  return workbook.getWorksheet('Equipment Data') ?? workbook.worksheets[0] ?? null;
}
