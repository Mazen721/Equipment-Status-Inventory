import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  ROOM_ATTRIBUTE_KEYS,
  SPACE_TYPE_LABELS_AR,
  detectColumnShift,
  extractPeripheralsSummary,
  normalizeArabicText,
  parseRoomAttributeValue,
  type FloorLevel,
  type PeripheralsSummary,
  type RoomAttributeKey,
  type RoomAttributeValue,
  type SpaceType,
} from 'shared';

// Canonical room-survey parser (research §4.2–4.4). Reads the 5 canonical
// workbooks in reference-data/buildings-survey/ ONLY (duplicates-archive/ is
// never touched) and produces the exact 241 seeded spaces: 233 workbook rooms
// + 3 enumerated Data Center spaces + 5 enumerated Building B spaces.

export interface ParsedBuildingSeed {
  code: string;
  nameAr: string;
  nameEn: string;
  facultyAr: string;
  isOutdoorZone: boolean;
  fiberConnectivity: 'dual_path' | 'single_path' | 'not_connected';
  mdfCount: number;
  sortOrder: number;
}

export interface ParsedSpaceSeed {
  buildingCode: string;
  floorLevel: FloorLevel;
  floorLabelAr: string;
  code: string;
  rawCode: string;
  nameAr: string;
  spaceType: SpaceType;
  studentCapacity: number | null;
  areaSqm: number | null;
  attributes: Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }>;
  peripheralsSummary: PeripheralsSummary;
  sourceRowNumber: number | null;
  shiftOverrideApplied: boolean;
}

export interface ParsedBuildingsResult {
  buildings: ParsedBuildingSeed[];
  spaces: ParsedSpaceSeed[];
  warnings: string[];
}

export const SEEDED_BUILDINGS: readonly ParsedBuildingSeed[] = [
  { code: 'DC', nameAr: 'مركز البيانات الرئيسي', nameEn: 'Main Data Center', facultyAr: 'مركز البيانات والبنية التحتية', isOutdoorZone: false, fiberConnectivity: 'dual_path', mdfCount: 1, sortOrder: 0 },
  { code: 'A', nameAr: 'مبنى A — كلية الصيدلة وكلية الاقتصاد والعلوم الإدارية', nameEn: 'Building A — Pharmacy & Business', facultyAr: 'كلية الصيدلة وكلية الاقتصاد والعلوم الإدارية', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 1 },
  { code: 'B', nameAr: 'مبنى B — كلية العلوم الإنسانية', nameEn: 'Building B — Humanities', facultyAr: 'كلية العلوم الإنسانية', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 2 },
  { code: 'C', nameAr: 'مبنى C — كلية التمريض', nameEn: 'Building C — Nursing', facultyAr: 'كلية التمريض', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 3 },
  { code: 'D', nameAr: 'مبنى D — معامل مهارات التمريض', nameEn: 'Building D — Nursing Skills Labs', facultyAr: 'كلية التمريض', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 0, sortOrder: 4 },
  { code: 'E', nameAr: 'مبنى E — كلية تكنولوجيا العلوم الصحية التطبيقية', nameEn: 'Building E — Applied Health Sciences Technology', facultyAr: 'كلية تكنولوجيا العلوم الصحية التطبيقية', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 5 },
  { code: 'F', nameAr: 'مبنى F — كلية طب الأسنان', nameEn: 'Building F — Dentistry', facultyAr: 'كلية طب الأسنان', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 6 },
  { code: 'G', nameAr: 'مبنى G — كلية الطب البشري', nameEn: 'Building G — Medicine', facultyAr: 'كلية الطب البشري', isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 7 },
  { code: 'OUTDOOR', nameAr: 'المحيط الخارجي للحرم الجامعي', nameEn: 'Campus Outdoor Perimeter', facultyAr: 'الحرم الجامعي', isOutdoorZone: true, fiberConnectivity: 'not_connected', mdfCount: 0, sortOrder: 8 },
];

// Exported for the user-import service (T043), which must normalize floors,
// space types, and attribute cells exactly the way the seed does.
export const CANONICAL_FLOOR_LABELS: Record<FloorLevel, string> = {
  basement: 'البدروم',
  ground: 'الدور الأرضي',
  first: 'الأول علوي',
  second: 'الثاني علوي',
  third: 'الثالث علوي',
  fourth: 'الرابع علوي',
  roof: 'السطح',
};

export function floorLevelFromText(rawFloorText: string): FloorLevel | null {
  const text = normalizeArabicText(rawFloorText);
  if (text === '') return null;
  if (text.includes('بدروم')) return 'basement';
  if (text.includes('سطح')) return 'roof';
  if (text.includes('ارضي') || text.includes('أرضي') || text === '0') return 'ground';
  if (text.includes('ثالث') || text === '3') return 'third';
  if (text.includes('رابع') || text === '4') return 'fourth';
  if (text.includes('ثاني') || text === '2') return 'second';
  if (text.includes('اول') || text.includes('أول') || text === '1') return 'first';
  return null;
}

export function mapSpaceType(typeText: string, nameText: string, code: string): SpaceType {
  const combined = normalizeArabicText(`${typeText} ${nameText}`);
  if (code === 'C207' || combined.includes('مكتبة')) return 'library';
  if (combined.includes('صيدلي')) return 'virtual_pharmacy';
  if (combined.includes('محاكاة')) return 'simulation_lab';
  if (combined.includes('حاسب') || combined.includes('كمبيوتر')) return 'computer_lab';
  if (combined.includes('أشعة') || combined.includes('اشعة')) return 'xray_room';
  if (combined.includes('تعقيم')) {
    return normalizeArabicText(typeText).includes('غرفة') ? 'sterilization_room' : 'sterilization_lab';
  }
  if (combined.includes('عيادة')) return 'clinic';
  if (combined.includes('كنترول') || combined.includes('كترول')) return 'control_room';
  if (combined.includes('اجتماعات')) return 'meeting_room';
  if (combined.includes('مدرج')) return 'lecture_hall';
  if (combined.includes('معمل')) return 'lab';
  if (combined.includes('مكتب')) return 'office';
  return 'classroom';
}

function firstInteger(text: string): number | null {
  const match = normalizeArabicText(text).match(/\d+/);
  return match ? Number.parseInt(match[0], 10) : null;
}

function cellText(row: ExcelJS.Row, columnNumber: number): string {
  const value = row.getCell(columnNumber).value;
  if (value == null) return '';
  if (value instanceof Date) return '';
  if (typeof value === 'object') return row.getCell(columnNumber).text ?? '';
  return String(value);
}

interface WorkbookLayout {
  fileName: string;
  /** 'standard' = A..AA shared layout; 'dentistry' = Building F shifted layout. */
  kind: 'standard' | 'dentistry';
  fixedBuildingCode: string | null;
}

const WORKBOOK_LAYOUTS: readonly WorkbookLayout[] = [
  { fileName: 'building-A-pharmacy-business.xlsx', kind: 'standard', fixedBuildingCode: 'A' },
  { fileName: 'building-C-D-nursing.xlsx', kind: 'standard', fixedBuildingCode: null },
  { fileName: 'building-E-health-sciences.xlsx', kind: 'standard', fixedBuildingCode: 'E' },
  { fileName: 'building-F-dentistry.xlsx', kind: 'dentistry', fixedBuildingCode: 'F' },
  { fileName: 'building-G-medicine.xlsx', kind: 'standard', fixedBuildingCode: 'G' },
];

// The one verified canonical seed override (research §4.4): Building A
// row 35 (A218) is shifted one column left from the sound-system column
// onward. The seed realigns it; user imports skip such rows instead.
const A218_OVERRIDE = { fileName: 'building-A-pharmacy-business.xlsx', rowNumber: 35 };

function realignShiftedAttributeValues(rawValues: string[]): string[] {
  const firstShiftedIndex = 3; // soundSystem — the cell that was deleted
  const segment = rawValues.slice(firstShiftedIndex);
  return [
    ...rawValues.slice(0, firstShiftedIndex),
    '',
    ...segment.slice(0, segment.length - 1),
  ];
}

export function buildAttributes(
  rawByKey: Record<RoomAttributeKey, string>,
  spaceType: SpaceType,
): Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }> {
  const attributes = {} as Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }>;
  for (const key of ROOM_ATTRIBUTE_KEYS) {
    const rawText = normalizeArabicText(rawByKey[key]);
    attributes[key] = {
      ...parseRoomAttributeValue(key, rawByKey[key], spaceType),
      ...(rawText === '' ? {} : { rawText }),
    };
  }
  return attributes;
}

function unknownAttributes(): Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }> {
  const attributes = {} as Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }>;
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  return attributes;
}

const EMPTY_PERIPHERALS: PeripheralsSummary = {
  labPcCount: 0,
  officePcCount: 0,
  zeroThinClientCount: 0,
  printerBwCount: 0,
  printerColorCount: 0,
  copierCount: 0,
  scannerCount: 0,
};

// research §4.2 enumerated operational spaces (not present in any workbook).
const ENUMERATED_SPACES: readonly ParsedSpaceSeed[] = [
  { buildingCode: 'DC', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'DC-01', rawCode: 'DC-01', nameAr: 'غرفة السيرفرات الرئيسية', spaceType: 'data_center_room', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'DC', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'DC-02', rawCode: 'DC-02', nameAr: 'غرفة التحكم والمراقبة NOC/SOC', spaceType: 'noc_soc_room', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'DC', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'DC-03', rawCode: 'DC-03', nameAr: 'غرفة الطاقة والـ UPS', spaceType: 'mdf_idf_room', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'B', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'B001', rawCode: 'B001', nameAr: 'المدخل الرئيسي وبوابات الدخول', spaceType: 'office', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'B', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'B002', rawCode: 'B002', nameAr: 'غرفة التوزيع الرئيسية MDF — علوم إنسانية', spaceType: 'mdf_idf_room', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'B', floorLevel: 'ground', floorLabelAr: CANONICAL_FLOOR_LABELS.ground, code: 'B003', rawCode: 'B003', nameAr: 'مدرج 1 — علوم إنسانية', spaceType: 'lecture_hall', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'B', floorLevel: 'first', floorLabelAr: CANONICAL_FLOOR_LABELS.first, code: 'B101', rawCode: 'B101', nameAr: 'ممر القاعات ومنطقة التحكم بالأبواب', spaceType: 'classroom', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
  { buildingCode: 'B', floorLevel: 'first', floorLabelAr: CANONICAL_FLOOR_LABELS.first, code: 'B102', rawCode: 'B102', nameAr: 'غرفة مراقبة الكاميرات والأمن', spaceType: 'control_room', studentCapacity: null, areaSqm: null, attributes: unknownAttributes(), peripheralsSummary: EMPTY_PERIPHERALS, sourceRowNumber: null, shiftOverrideApplied: false },
];

function parseStandardRow(
  row: ExcelJS.Row,
  layout: WorkbookLayout,
  carriedFloor: { level: FloorLevel; labelAr: string } | null,
  warnings: string[],
): ParsedSpaceSeed | null {
  const rawCodeCell = cellText(row, 2).trim();
  const nameCell = cellText(row, 3).trim();
  // Building E stores the full code (E003) in the name column and only the
  // numeric part in the code column.
  const isBuildingE = layout.fixedBuildingCode === 'E';
  const rawCode = isBuildingE ? nameCell : rawCodeCell;
  if (rawCode === '') return null;
  const code = normalizeArabicText(rawCode).replace(/\s+/g, '').toUpperCase();
  const buildingCode = layout.fixedBuildingCode ?? code.charAt(0);
  const floorText = cellText(row, 1).trim();
  const parsedFloorLevel = floorLevelFromText(floorText);
  const floor = parsedFloorLevel
    ? { level: parsedFloorLevel, labelAr: floorText === '' || /^\d+$/.test(floorText) ? CANONICAL_FLOOR_LABELS[parsedFloorLevel] : floorText }
    : carriedFloor;
  if (floor == null) {
    warnings.push(`${layout.fileName} الصف ${row.number} (${code}): لا يمكن تحديد الدور — تم تخطي الصف`);
    return null;
  }
  const typeText = cellText(row, 4);
  const nameAr = isBuildingE || nameCell === '' ? '' : nameCell;
  const spaceType = mapSpaceType(typeText, nameCell, code);
  const resolvedNameAr =
    nameAr !== '' ? nameAr : `${code} — ${SPACE_TYPE_LABELS_AR[spaceType]}`;

  let rawValues = ROOM_ATTRIBUTE_KEYS.map((_, index) => cellText(row, 6 + index));
  let shiftOverrideApplied = false;
  if (layout.fileName === A218_OVERRIDE.fileName && row.number === A218_OVERRIDE.rowNumber) {
    rawValues = realignShiftedAttributeValues(rawValues);
    shiftOverrideApplied = true;
    warnings.push(
      `${layout.fileName} الصف ${row.number} (${code}): تم تطبيق إعادة محاذاة الأعمدة المعتمدة للبذرة الأساسية (إزاحة موثقة بمقدار عمود واحد)`,
    );
  }
  const rawByKey = {} as Record<RoomAttributeKey, string>;
  ROOM_ATTRIBUTE_KEYS.forEach((key, index) => {
    rawByKey[key] = rawValues[index] ?? '';
  });
  if (!shiftOverrideApplied) {
    for (const finding of detectColumnShift(rawByKey)) {
      warnings.push(
        `${layout.fileName} الصف ${row.number} (${code}): قيمة "${finding.matchedValue}" في عمود ${finding.attributeKey} تخص عمود ${finding.ownerAttributeKey} (إزاحة محتملة)`,
      );
    }
  }
  return {
    buildingCode,
    floorLevel: floor.level,
    floorLabelAr: floor.labelAr,
    code,
    rawCode,
    nameAr: resolvedNameAr,
    spaceType,
    studentCapacity: firstInteger(cellText(row, 5)),
    areaSqm: null,
    attributes: buildAttributes(rawByKey, spaceType),
    peripheralsSummary: extractPeripheralsSummary({
      computersText: rawByKey.lecturerLabComputers,
      notesText: rawByKey.additionalNotes,
      spaceType,
    }),
    sourceRowNumber: row.number,
    shiftOverrideApplied,
  };
}

function parseDentistryRow(
  row: ExcelJS.Row,
  layout: WorkbookLayout,
  warnings: string[],
): ParsedSpaceSeed | null {
  const rawCode = cellText(row, 2).trim();
  if (rawCode === '') return null;
  const code = normalizeArabicText(rawCode).replace(/\s+/g, '').toUpperCase();
  const floorLevel = floorLevelFromText(cellText(row, 1));
  if (floorLevel == null) {
    warnings.push(`${layout.fileName} الصف ${row.number} (${code}): لا يمكن تحديد الدور — تم تخطي الصف`);
    return null;
  }
  const typeText = cellText(row, 3);
  const spaceType = mapSpaceType(typeText, '', code);
  // Building F merges its split داتاشو + بروجكتور columns into the single
  // projector attribute (research §4.3 row 2 pair rule).
  const datashowRaw = cellText(row, 6);
  const projectorRaw = cellText(row, 7);
  const rawByKey = {} as Record<RoomAttributeKey, string>;
  rawByKey.interactiveScreen = cellText(row, 5);
  rawByKey.projector =
    datashowRaw !== '' || projectorRaw !== '' ? `${datashowRaw}|${projectorRaw}` : '';
  ROOM_ATTRIBUTE_KEYS.slice(2).forEach((key, index) => {
    rawByKey[key] = cellText(row, 8 + index);
  });
  const capacityOrAreaText = cellText(row, 4);
  const isCapacity = capacityOrAreaText.includes('طالب');
  return {
    buildingCode: 'F',
    floorLevel,
    floorLabelAr: CANONICAL_FLOOR_LABELS[floorLevel],
    code,
    rawCode,
    nameAr: `${code} — ${SPACE_TYPE_LABELS_AR[spaceType]}`,
    spaceType,
    studentCapacity: isCapacity ? firstInteger(capacityOrAreaText) : null,
    areaSqm: isCapacity ? null : firstInteger(capacityOrAreaText),
    attributes: buildAttributes(rawByKey, spaceType),
    peripheralsSummary: extractPeripheralsSummary({
      computersText: rawByKey.lecturerLabComputers,
      notesText: rawByKey.additionalNotes,
      spaceType,
    }),
    sourceRowNumber: row.number,
    shiftOverrideApplied: false,
  };
}

export async function parseBuildingsWorkbooks(
  buildingsSurveyDir: string,
): Promise<ParsedBuildingsResult> {
  const warnings: string[] = [];
  const spaces: ParsedSpaceSeed[] = [];
  for (const layout of WORKBOOK_LAYOUTS) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(buildingsSurveyDir, layout.fileName));
    const worksheet = workbook.worksheets[0];
    if (worksheet == null) {
      warnings.push(`${layout.fileName}: لا توجد ورقة عمل — تم تخطي الملف`);
      continue;
    }
    let carriedFloor: { level: FloorLevel; labelAr: string } | null = null;
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return; // header row
      const floorText = cellText(row, 1).trim();
      const parsedLevel = floorLevelFromText(floorText);
      if (parsedLevel != null) {
        carriedFloor = {
          level: parsedLevel,
          labelAr:
            floorText === '' || /^\d+$/.test(floorText)
              ? CANONICAL_FLOOR_LABELS[parsedLevel]
              : floorText,
        };
      }
      const parsed =
        layout.kind === 'dentistry'
          ? parseDentistryRow(row, layout, warnings)
          : parseStandardRow(row, layout, carriedFloor, warnings);
      if (parsed != null) spaces.push(parsed);
    });
  }
  return { buildings: [...SEEDED_BUILDINGS], spaces: [...spaces, ...ENUMERATED_SPACES], warnings };
}
