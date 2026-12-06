// Room smart-readiness attribute catalogue and the raw-workbook parsing
// rules fixed by research.md §4.3 (complete 22-attribute mapping table) and
// §4.4 (column-shift detection + peripherals extraction grammar). The seed
// (T029) and the Excel importer (T043) both parse through these functions so
// a raw cell can never be interpreted two different ways.

import type { RoomAttributeKey, RoomAttributeState, SpaceType } from './enums.js';

export interface RoomAttributeValue {
  state: RoomAttributeState;
  quantity?: number;
  sizeInches?: number;
  specNote?: string;
}

export interface PeripheralsSummary {
  labPcCount: number;
  officePcCount: number;
  zeroThinClientCount: number;
  printerBwCount: number;
  printerColorCount: number;
  copierCount: number;
  scannerCount: number;
}

export interface RoomAttributeDefinition {
  key: RoomAttributeKey;
  labelAr: string;
  sourceHeaders: readonly string[];
}

export const ROOM_ATTRIBUTES: readonly RoomAttributeDefinition[] = [
  { key: 'interactiveScreen', labelAr: 'شاشة تفاعلية', sourceHeaders: ['شاشة تفاعلية'] },
  { key: 'projector', labelAr: 'داتاشو / بروجكتور', sourceHeaders: ['داتاشو', 'داتا شو', 'بروجكتور'] },
  { key: 'camera', labelAr: 'كاميرا', sourceHeaders: ['كاميرا'] },
  { key: 'soundSystem', labelAr: 'نظام صوت', sourceHeaders: ['نظام صوت'] },
  { key: 'motorizedCurtains', labelAr: 'ستائر كهربائية', sourceHeaders: ['ستائر كهربائية'] },
  { key: 'automatedAttendance', labelAr: 'نظام غياب آلي', sourceHeaders: ['نظام غياب آلي'] },
  { key: 'electronicDoors', labelAr: 'أبواب إلكترونية', sourceHeaders: ['أبواب إلكترونية'] },
  { key: 'lecturerLabComputers', labelAr: 'كمبيوتر المحاضر / المعمل', sourceHeaders: ['كمبيوتر المحاضر'] },
  { key: 'rackUnit', labelAr: 'وحدة راك', sourceHeaders: ['وحدة راك'] },
  { key: 'tvDisplay', labelAr: 'شاشة تليفزيون', sourceHeaders: ['شاشة تليفزيون'] },
  { key: 'wifi', labelAr: 'واي فاي', sourceHeaders: ['واي فاي'] },
  { key: 'smartBoard', labelAr: 'Smart Board', sourceHeaders: ['Smart Board'] },
  { key: 'centralControlPlatform', labelAr: 'منصة تحكم مركزية', sourceHeaders: ['منصة تحكم مركزية'] },
  { key: 'liveStreaming', labelAr: 'إمكانية البث المباشر', sourceHeaders: ['إمكانية البث المباشر'] },
  { key: 'wiredWirelessCharger', labelAr: 'شاحن سلكي/لاسلكي', sourceHeaders: ['شاحن سلكى /لاسلكي'] },
  { key: 'lectureCapture', labelAr: 'نظام تسجيل المحاضرات', sourceHeaders: ['نظام تسجيل المحاضرات'] },
  { key: 'barcodeReader', labelAr: 'قارئ باركود', sourceHeaders: ['قارئ باركود'] },
  { key: 'studentInteractivePlatform', labelAr: 'منصة تفاعلية للطلاب', sourceHeaders: ['منصة تفاعلية للطلاب'] },
  { key: 'cloudDigitalWhiteboard', labelAr: 'سبورة رقمية سحابية', sourceHeaders: ['سبورة رقمية سحابية'] },
  { key: 'energyManagement', labelAr: 'نظام إدارة الطاقة', sourceHeaders: ['نظام إدارة الطاقة'] },
  { key: 'camera360', labelAr: 'كاميرا 360 درجة', sourceHeaders: ['كاميرا 360 درجة'] },
  { key: 'additionalNotes', labelAr: 'ملاحظات وتجهيزات مكتبية', sourceHeaders: ['ملاحظات'] },
];

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalizeArabicText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRawValue(raw: string | null | undefined): string {
  return raw == null ? '' : normalizeArabicText(raw);
}

// Exclusive vocabularies owned by one column each (research §4.4). A token
// found in any other column means the row's cells shifted by one column.
export const COLUMN_SHIFT_SIGNATURES: Partial<Record<RoomAttributeKey, RegExp>> = {
  motorizedCurtains: /يدوي[ةه]/,
  electronicDoors: /مقفل عادي|بطاقة|غير مفعل[ةه]/,
  lecturerLabComputers: /جهاز|كمبيوتر|صفري|thin client|all-in-one|\bi[357]\b/i,
};

export interface ColumnShiftFinding {
  attributeKey: RoomAttributeKey;
  ownerAttributeKey: RoomAttributeKey;
  matchedValue: string;
}

export function detectColumnShift(
  cells: Partial<Record<RoomAttributeKey, string>>,
): ColumnShiftFinding[] {
  const findings: ColumnShiftFinding[] = [];
  for (const [ownerKey, signature] of Object.entries(COLUMN_SHIFT_SIGNATURES) as Array<
    [RoomAttributeKey, RegExp]
  >) {
    for (const [cellKey, rawValue] of Object.entries(cells) as Array<
      [RoomAttributeKey, string | undefined]
    >) {
      if (cellKey === ownerKey || rawValue == null) continue;
      if (signature.test(normalizeArabicText(rawValue))) {
        findings.push({ attributeKey: cellKey, ownerAttributeKey: ownerKey, matchedValue: rawValue });
      }
    }
  }
  return findings;
}

export function parseInteractiveScreenValue(raw: string | null | undefined): RoomAttributeValue {
  const value = normalizeRawValue(raw);
  if (value === '') return { state: 'unknown' };
  if (value === 'لا' || value === 'للا') return { state: 'not_installed' };
  // Size-vs-count rule (§4.3): "86" here is a screen SIZE (one unit), while
  // the simulation-lab parenthetical is a real count of 40 screens.
  if (/86/.test(value) && !/محاكا/.test(value)) {
    return { state: 'operating', quantity: 1, sizeInches: 86 };
  }
  const simulationMatch = value.match(/(\d+)\s*شاشه?\s*محاكا[ةه]/);
  if (simulationMatch) {
    return {
      state: 'operating',
      quantity: Number.parseInt(simulationMatch[1], 10),
      specNote: 'شاشة محاكاة',
    };
  }
  if (value.startsWith('نعم')) return { state: 'operating', quantity: 1 };
  return { state: 'operating', specNote: value };
}

const COUNTED_PC_PATTERN =
  /(?:عدد\s*)?(\d+)\s*(?:جهاز|اجهزه|أجهزة|كمبيوتر)?\s*(i[357]|all[- ]?in[- ]?one)/i;
const COUNTED_DEVICE_PATTERN = /(?:عدد\s*)?(\d+)\s*(?:جهاز|اجهزه|أجهزة|كمبيوتر)/;
const BARE_PC_PATTERN = /^(?:نعم\s*\(?\s*)?(?:جهاز|كمبيوتر)\s*(i[357]|all[- ]?in[- ]?one)?/i;
const BARE_ALL_IN_ONE_PATTERN = /all[- ]?in[- ]?one/i;
const ZERO_THIN_CLIENT_PATTERN =
  /(?:عدد\s*)?(\d+)?\s*(?:جهاز|كمبيوتر)?\s*(?:لينوفو\s*)?(?:صفري|thin\s*client|zero\s*client)/i;
const PRINTER_BW_PATTERN = /(\d+)?\s*طابع[ةه]\s*اسود/;
const PRINTER_COLOR_PATTERN = /(\d+)?\s*طابع[ةه]\s*الوان/;
const COPIER_PATTERN = /(\d+)?\s*ماكين[ةه]\s*تصوير/;
const SCANNER_PATTERN = /(\d+)?\s*(?:اسكنر|سكانر)(?:\s*تصحيح\s*الكتروني)?/;

const LAB_SPACE_TYPES: ReadonlySet<SpaceType> = new Set(['computer_lab', 'simulation_lab', 'lab']);

function splitClauses(text: string): string[] {
  return text
    .split(/\s*\+\s*|\s+و\s+/)
    .map((clause) => clause.trim())
    .filter((clause) => clause !== '');
}

function countFromMatch(match: RegExpMatchArray | null): number {
  if (match == null) return 0;
  return match[1] == null ? 1 : Number.parseInt(match[1], 10);
}

export function extractPeripheralsSummary(input: {
  computersText?: string | null;
  notesText?: string | null;
  spaceType: SpaceType;
}): PeripheralsSummary {
  const summary: PeripheralsSummary = {
    labPcCount: 0,
    officePcCount: 0,
    zeroThinClientCount: 0,
    printerBwCount: 0,
    printerColorCount: 0,
    copierCount: 0,
    scannerCount: 0,
  };

  let pcCount = 0;
  const computersText = normalizeRawValue(input.computersText);
  for (const clause of splitClauses(computersText)) {
    const zeroMatch = clause.match(ZERO_THIN_CLIENT_PATTERN);
    if (zeroMatch != null && !COUNTED_PC_PATTERN.test(clause)) {
      summary.zeroThinClientCount += countFromMatch(zeroMatch);
      continue;
    }
    const countedMatch = clause.match(COUNTED_PC_PATTERN) ?? clause.match(COUNTED_DEVICE_PATTERN);
    if (countedMatch != null) {
      pcCount += Number.parseInt(countedMatch[1], 10);
      continue;
    }
    if (BARE_PC_PATTERN.test(clause) || BARE_ALL_IN_ONE_PATTERN.test(clause)) {
      pcCount += 1;
    }
  }
  if (LAB_SPACE_TYPES.has(input.spaceType)) {
    summary.labPcCount = pcCount;
  } else {
    summary.officePcCount = pcCount;
  }

  const notesText = normalizeRawValue(input.notesText);
  for (const clause of splitClauses(notesText)) {
    summary.printerBwCount += countFromMatch(clause.match(PRINTER_BW_PATTERN));
    summary.printerColorCount += countFromMatch(clause.match(PRINTER_COLOR_PATTERN));
    summary.copierCount += countFromMatch(clause.match(COPIER_PATTERN));
    summary.scannerCount += countFromMatch(clause.match(SCANNER_PATTERN));
  }
  return summary;
}

function parentheticalNote(value: string): string | undefined {
  const openIndex = value.indexOf('(');
  if (openIndex === -1) return undefined;
  const note = value
    .slice(openIndex + 1)
    .replace(/\)\s*$/, '')
    .trim();
  return note === '' ? undefined : note;
}

// Full §4.3 mapping for one raw cell. `spaceType` is only needed to size the
// lecturerLabComputers quantity via the peripherals grammar.
export function parseRoomAttributeValue(
  attributeKey: RoomAttributeKey,
  raw: string | null | undefined,
  spaceType: SpaceType = 'classroom',
): RoomAttributeValue {
  const value = normalizeRawValue(raw);
  if (value === '') return { state: 'unknown' };

  if (attributeKey === 'additionalNotes') {
    return { state: 'operating', specNote: value };
  }
  if (attributeKey === 'interactiveScreen') {
    return parseInteractiveScreenValue(value);
  }
  if (attributeKey === 'lecturerLabComputers') {
    if (value === 'لا' || value === 'للا') return { state: 'not_installed' };
    const peripherals = extractPeripheralsSummary({ computersText: value, spaceType });
    const quantity =
      peripherals.labPcCount + peripherals.officePcCount + peripherals.zeroThinClientCount;
    return quantity > 0
      ? { state: 'operating', quantity, specNote: value }
      : { state: 'operating', specNote: value };
  }
  if (attributeKey === 'projector' && value.includes('|')) {
    const parts = value.split('|').map((part) => part.trim());
    return parts.some((part) => part.startsWith('نعم'))
      ? { state: 'operating', specNote: value }
      : { state: 'not_installed' };
  }
  if (attributeKey === 'liveStreaming' && value.includes('لم يتم') && value.includes('ختبار')) {
    return { state: 'installed_inactive', specNote: 'لم يتم الاختبار' };
  }
  if (/غير مفعل[ةه]/.test(value)) {
    return { state: 'installed_inactive', specNote: 'غير مفعلة' };
  }
  if (value === 'يدوي' || value === 'لا (يدوي)') {
    return { state: 'manual_only', specNote: 'يدوي' };
  }
  if (value === 'لا (يدوية)') {
    return { state: 'manual_only', specNote: 'يدوية' };
  }
  if (value === 'لا (مقفل عادي)') {
    return { state: 'manual_only', specNote: 'مقفل عادي' };
  }
  if (value === 'لا' || value === 'للا') {
    return { state: 'not_installed' };
  }
  if (value.startsWith('لا')) {
    const note = parentheticalNote(value);
    return note == null ? { state: 'not_installed' } : { state: 'not_installed', specNote: note };
  }
  if (value.startsWith('نعم')) {
    const note = parentheticalNote(value);
    return note == null ? { state: 'operating' } : { state: 'operating', specNote: note };
  }
  // Any other non-empty value (e.g. wifi "Orange", projector "حائطي") means
  // the attribute exists and works; the raw text is preserved as the note.
  return { state: 'operating', specNote: value };
}

interface RoomAttributeCarrier {
  attributes?: Partial<Record<RoomAttributeKey, RoomAttributeValue>>;
}

// Gap rollups count ONLY explicit negative states — `unknown` (blank source
// cell) is excluded by construction (research §4.3 universal rule 1).
export function countRoomsMissingAttribute(
  rooms: readonly RoomAttributeCarrier[],
  attributeKey: RoomAttributeKey,
): number {
  return rooms.filter((room) => room.attributes?.[attributeKey]?.state === 'not_installed').length;
}

export function countRoomsWithInactiveAttribute(
  rooms: readonly RoomAttributeCarrier[],
  attributeKey: RoomAttributeKey,
): number {
  return rooms.filter((room) => room.attributes?.[attributeKey]?.state === 'installed_inactive')
    .length;
}
