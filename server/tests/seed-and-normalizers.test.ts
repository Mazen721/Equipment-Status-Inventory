import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  parseBuildingsWorkbooks,
  type ParsedBuildingsResult,
} from '../src/seed/parse-buildings-xlsx.js';
import {
  parseEquipmentWorkbook,
  parseWorkbookDate,
  type ParsedEquipmentResult,
} from '../src/seed/parse-equipment-xlsx.js';
import {
  parseReadinessDocx,
  splitBenchmark,
  splitReadinessResponse,
  type ParsedReadinessResult,
} from '../src/seed/parse-readiness-docx.js';

// T068 — parser-level verification against the REAL reference files.
// The DB-level seed outcome (241 spaces incl. enumerated DC/B, idempotency,
// skipped_user_modified) is covered by seed.test.ts; this suite pins the
// normalizers themselves: per-building room counts, the A218 realignment,
// the 22-attribute shape, row-keyed MOHESR categorization, workbook date
// normalization, and the readiness verdict/metric split rule — so a parser
// regression fails here even before any database is involved.

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SURVEY_DIR = path.join(REPO_ROOT, 'reference-data', 'buildings-survey');
const EQUIPMENT_FILE = path.join(
  REPO_ROOT,
  'reference-data',
  'specs-and-checklists',
  'equipment-status-inventory-v2.xlsx',
);
const READINESS_FILE = path.join(
  REPO_ROOT,
  'reference-data',
  'specs-and-checklists',
  'digital-readiness-checklist-v2.docx',
);

const ATTRIBUTE_STATES = ['operating', 'installed_inactive', 'manual_only', 'not_installed', 'unknown'];

let buildings: ParsedBuildingsResult;
let equipment: ParsedEquipmentResult;
let readiness: ParsedReadinessResult;

beforeAll(async () => {
  buildings = await parseBuildingsWorkbooks(SURVEY_DIR);
  equipment = await parseEquipmentWorkbook(EQUIPMENT_FILE);
  readiness = await parseReadinessDocx(READINESS_FILE);
});

describe('buildings workbook parser (T029)', () => {
  it.each([
    ['A', 47],
    ['C', 23],
    ['D', 2],
    ['E', 55],
    ['F', 65],
    ['G', 41],
  ])('building %s → exactly %i rooms', (buildingCode, expectedCount) => {
    const count = buildings.spaces.filter((space) => space.buildingCode === buildingCode).length;
    expect(count).toBe(expectedCount);
  });

  it('totals 241 spaces: 233 workbook rooms + 3 DC + 5 Building B enumerated spaces', () => {
    expect(buildings.spaces).toHaveLength(241);
    const workbookRooms = buildings.spaces.filter((space) =>
      ['A', 'C', 'D', 'E', 'F', 'G'].includes(space.buildingCode),
    );
    expect(workbookRooms).toHaveLength(233);
    expect(buildings.spaces.filter((space) => space.buildingCode === 'DC')).toHaveLength(3);
    expect(buildings.spaces.filter((space) => space.buildingCode === 'B')).toHaveLength(5);
  });

  it('realigns the verified A218 row-35 shift instead of dropping the room', () => {
    const a218 = buildings.spaces.find((space) => space.buildingCode === 'A' && space.code === 'A218');
    expect(a218).toBeDefined();
    expect(a218?.shiftOverrideApplied).toBe(true);
    expect(buildings.warnings.some((warning) => warning.includes('A218'))).toBe(true);
    // After realignment the Lenovo thin-client text lands back in the
    // computers column, not in electronicDoors.
    expect(a218?.attributes.electronicDoors.state).not.toBe('unknown');
    expect(a218?.attributes.lecturerLabComputers.rawText ?? '').toContain('لينوفو');
  });

  it('gives every room the full 22-attribute profile with only 5-state values', () => {
    for (const space of buildings.spaces) {
      const values = Object.values(space.attributes);
      expect(values).toHaveLength(22);
      for (const value of values) {
        expect(ATTRIBUTE_STATES).toContain(value.state);
      }
    }
  });

  it('maps all 41 Building G electronic doors to installed_inactive (غير مفعّلة)', () => {
    const gSpaces = buildings.spaces.filter((space) => space.buildingCode === 'G');
    expect(gSpaces).toHaveLength(41);
    for (const space of gSpaces) {
      expect(space.attributes.electronicDoors.state).toBe('installed_inactive');
    }
  });

  it('keeps blank source cells as unknown so they stay out of negative gaps', () => {
    const unknownCount = buildings.spaces.reduce(
      (total, space) =>
        total + Object.values(space.attributes).filter((value) => value.state === 'unknown').length,
      0,
    );
    expect(unknownCount).toBeGreaterThan(0);
  });
});

describe('equipment workbook parser (T030)', () => {
  it('parses 7 Section A DC rows and exactly 33 Section B batches (rows 16..48)', () => {
    expect(equipment.dcItems).toHaveLength(7);
    expect(equipment.equipmentItems).toHaveLength(33);
    const rowNumbers = equipment.equipmentItems.map((item) => item.sourceRowNumber);
    expect(Math.min(...rowNumbers)).toBe(16);
    expect(Math.max(...rowNumbers)).toBe(48);
  });

  it('maps every raw "Delivered" uniformly to delivered_not_approved (Clarification 1)', () => {
    for (const item of equipment.equipmentItems) {
      expect(item.status).toBe('delivered_not_approved');
    }
  });

  it('categorizes all 33 rows with unique deterministic seedKeys', () => {
    const seedKeys = new Set(equipment.equipmentItems.map((item) => item.seedKey));
    expect(seedKeys.size).toBe(33);
    for (const item of equipment.equipmentItems) {
      expect(item.mohesrCategory).toBeTruthy();
      expect(item.quantity).toBeGreaterThan(0);
    }
  });

  it('keys the row-46 typo row to av_security by row number, not by raw text', () => {
    const row46 = equipment.equipmentItems.find((item) => item.sourceRowNumber === 46);
    expect(row46?.description).toContain('نسع');
    expect(row46?.mohesrCategory).toBe('av_security');
  });

  it('never surfaces the Section A placeholder party as a vendor', () => {
    for (const item of equipment.dcItems) {
      expect(item.responsibleVendorCode).not.toBe('اسم الجهة او المقاول');
    }
    expect(equipment.dcItems.some((item) => item.responsibleVendorCode == null)).toBe(true);
  });

  it.each([
    [44727, '2022-06-15'],
    ['15-06-2022', '2022-06-15'],
    [null, null],
    ['', null],
    ['ليس تاريخاً', null],
  ])('parseWorkbookDate(%s) → %s', (raw, expectedIsoDate) => {
    const parsed = parseWorkbookDate(raw as never);
    expect(parsed?.toISOString().slice(0, 10) ?? null).toBe(expectedIsoDate);
  });
});

describe('readiness checklist parser (T031)', () => {
  it('parses exactly 153 items across exactly 20 sub-tables', () => {
    expect(readiness.items).toHaveLength(153);
    expect(new Set(readiness.items.map((item) => item.subTableCode)).size).toBe(20);
    expect(new Set(readiness.items.map((item) => item.subTableIndex)).size).toBe(20);
  });

  it('merges source sections 2.C + 2.D into the single 2.C_D sub-table', () => {
    const merged = readiness.items.filter((item) => item.subTableCode === '2.C_D');
    expect(merged.length).toBeGreaterThan(0);
    for (const item of merged) {
      expect(item.code).toMatch(/^(P|D|PS)-/);
    }
    expect(readiness.items.some((item) => item.code === 'N-03a')).toBe(true);
    expect(readiness.items.some((item) => item.code === 'N-03b')).toBe(true);
  });

  it('pairs every item with its curated Arabic prompt from readiness-prompts-ar.json', () => {
    for (const item of readiness.items) {
      expect(item.promptAr.length).toBeGreaterThan(0);
      expect(item.promptAr).toMatch(/[؀-ۿ]/); // Arabic block U+0600–U+06FF
    }
  });

  it('draws items from all six sections and reproduces the verified 35/63/8/18/7/22 partition', () => {
    // R2-003: Section 5 is "DATA & INTEGRATION READINESS" and carries the
    // DI-01…DI-07 items; the SECTION 5 heading is nested in the last table of
    // section 4, so the parser derives the section from the sub-table code.
    expect(new Set(readiness.items.map((item) => item.sectionNumber))).toEqual(
      new Set([1, 2, 3, 4, 5, 6]),
    );
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    for (const item of readiness.items) counts[item.sectionNumber] += 1;
    expect(counts).toEqual({ 1: 35, 2: 63, 3: 8, 4: 18, 5: 7, 6: 22 });
    expect(Object.keys(readiness.universityInfo)).toHaveLength(15);
  });

  it.each([
    ['', 'unanswered', ''],
    ['____', 'unanswered', ''],
    ['Pending', 'unanswered', 'pending'],
    ['Yes', 'yes', ''],
    ['نعم', 'yes', ''],
    ['Partially', 'partially', ''],
    ['جزئياً', 'partially', ''],
    ['No', 'no', ''],
    ['لا يوجد', 'no', ''],
    ['N/A', 'na', ''],
    ['لا ينطبق', 'na', ''],
    ['قيد التنفيذ في مبنيين', 'unanswered', 'قيد التنفيذ في مبنيين'],
  ])('splitReadinessResponse(%j) → verdict %s, metric %j', (raw, response, observedValueText) => {
    expect(splitReadinessResponse(raw)).toEqual({ response, observedValueText });
  });

  it.each([
    ['ISO 27001 alignment محاذاة معيار أمن المعلومات', 'ISO 27001 alignment', 'محاذاة معيار أمن المعلومات'],
    ['English only benchmark', 'English only benchmark', ''],
    ['معيار عربي فقط', '', 'معيار عربي فقط'],
  ])('splitBenchmark(%j) splits at the first Arabic character', (raw, en, ar) => {
    expect(splitBenchmark(raw)).toEqual({ referenceBenchmarkEn: en, referenceBenchmarkAr: ar });
  });
});
