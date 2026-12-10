import ExcelJS from 'exceljs';
import type { ClientSession, HydratedDocument } from 'mongoose';
import {
  FLOOR_LEVEL_SORT_ORDER,
  ROOM_ATTRIBUTES,
  ROOM_ATTRIBUTE_KEYS,
  ROOM_ATTRIBUTE_STATE_BADGES,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPE_LABELS_AR,
  detectColumnShift,
  extractPeripheralsSummary,
  normalizeArabicText,
  parseRoomAttributeValue,
  type FloorLevel,
  type RoomAttributeKey,
  type RoomAttributeState,
  type RoomAttributeValue,
  type SpaceImportResult,
  type SpaceType,
} from 'shared';
import { AppError } from '../middleware/error-handler.js';
import { BuildingModel, type BuildingDocument } from '../models/building.model.js';
import { FloorModel, type FloorDocument } from '../models/floor.model.js';
import { SpaceModel, type SpaceDocument } from '../models/space.model.js';
import { getReferenceNameMaps } from './reference-cache.js';
import {
  CANONICAL_FLOOR_LABELS,
  floorLevelFromText,
  mapSpaceType,
} from '../seed/parse-buildings-xlsx.js';

// Room-survey Excel import/export (T043, research §4.3–4.4). The importer is
// header-driven so any building survey in the canonical layout (including
// Building F's split داتاشو/بروجكتور columns and Building G's merged floor
// cells) normalizes through the SAME shared cell parser the seed uses.
// One deliberate difference from the seed: a column-shifted row here is
// REJECTED with a loud Arabic row error — the verified A218 realignment is a
// seed-only canonical override and is never applied to user uploads.

const ATTRIBUTE_LABEL_BY_KEY = new Map(ROOM_ATTRIBUTES.map((attr) => [attr.key, attr.labelAr]));
const STATE_BY_LABEL = new Map<string, RoomAttributeState>(
  ROOM_ATTRIBUTE_STATES.map((state) => [ROOM_ATTRIBUTE_STATE_BADGES[state].labelAr, state]),
);

const FLOOR_HEADERS = ['الدور', 'الطابق'];
const CODE_HEADERS = ['رقم القاعة', 'كود الفراغ', 'رقم الفراغ', 'الكود'];
const NAME_HEADERS = ['اسم القاعة/المعمل', 'اسم الفراغ', 'اسم القاعة', 'الاسم'];
const TYPE_HEADERS = ['النوع (قاعة / مدرج / معمل)', 'النوع', 'نوع الفراغ'];
const CAPACITY_HEADERS = ['السعة (عدد الطلاب)', 'السعة', 'عدد الطلاب'];
const AREA_HEADERS = ['المساحة', 'المساحة (م²)', 'المساحة (م2)'];

function cellText(row: ExcelJS.Row, columnNumber: number | null): string {
  if (columnNumber == null) return '';
  const value = row.getCell(columnNumber).value;
  if (value == null || value instanceof Date) return '';
  if (typeof value === 'object') return row.getCell(columnNumber).text ?? '';
  return String(value);
}

function firstInteger(text: string): number | null {
  const match = normalizeArabicText(text).match(/\d+/);
  return match ? Number.parseInt(match[0], 10) : null;
}

interface SurveyColumns {
  floor: number;
  code: number;
  name: number | null;
  type: number | null;
  capacity: number | null;
  area: number | null;
  attributes: Partial<Record<RoomAttributeKey, number[]>>;
}

function mapSurveyColumns(headerRow: ExcelJS.Row, columnCount: number): SurveyColumns | null {
  const headerByColumn = new Map<number, string>();
  for (let column = 1; column <= columnCount; column += 1) {
    headerByColumn.set(column, normalizeArabicText(cellText(headerRow, column)));
  }
  const findColumn = (candidates: readonly string[]): number | null => {
    for (const [column, header] of headerByColumn) {
      if (candidates.some((candidate) => normalizeArabicText(candidate) === header)) {
        return column;
      }
    }
    return null;
  };
  const floor = findColumn(FLOOR_HEADERS);
  const code = findColumn(CODE_HEADERS);
  if (floor == null || code == null) return null;
  const attributes: Partial<Record<RoomAttributeKey, number[]>> = {};
  for (const definition of ROOM_ATTRIBUTES) {
    const matched: number[] = [];
    for (const [column, header] of headerByColumn) {
      if (
        definition.sourceHeaders.some(
          (sourceHeader) => normalizeArabicText(sourceHeader) === header,
        )
      ) {
        matched.push(column);
      }
    }
    if (matched.length > 0) attributes[definition.key] = matched;
  }
  if (Object.keys(attributes).length === 0) return null;
  return {
    floor,
    code,
    name: findColumn(NAME_HEADERS),
    type: findColumn(TYPE_HEADERS),
    capacity: findColumn(CAPACITY_HEADERS),
    area: findColumn(AREA_HEADERS),
    attributes,
  };
}

// Cells produced by our own exporter carry the canonical state label
// (متوفر ويعمل, غير متوفر, ...) instead of a raw survey value; recognize the
// label prefix so an exported survey can be re-imported without corrupting
// states, and keep any trailing details as the spec note.
function parseImportedAttributeValue(
  attributeKey: RoomAttributeKey,
  raw: string,
  spaceType: SpaceType,
): RoomAttributeValue {
  const value = normalizeArabicText(raw);
  if (value === '') return { state: 'unknown' };
  for (const [label, state] of STATE_BY_LABEL) {
    if (value === label) return { state };
    if (value.startsWith(`${label} `) || value.startsWith(`${label} (`)) {
      const remainder = value
        .slice(label.length)
        .replace(/^[—\-\s]+/, '')
        .replace(/^\((.*)\)$/, '$1')
        .trim();
      return remainder === '' ? { state } : { state, specNote: remainder };
    }
  }
  return parseRoomAttributeValue(attributeKey, raw, spaceType);
}

interface ParsedImportRow {
  building: BuildingDocument;
  floorLevel: FloorLevel;
  floorLabelAr: string;
  code: string;
  rawCode: string;
  nameAr: string;
  spaceType: SpaceType;
  studentCapacity: number | null;
  areaSqm: number | null;
  attributes: Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }>;
  peripheralsSummary: ReturnType<typeof extractPeripheralsSummary>;
}

interface ImportCaches {
  floorByBuildingLevel: Map<string, HydratedDocument<FloorDocument>>;
  spaceByBuildingCode: Map<string, HydratedDocument<SpaceDocument> | null>;
}

async function upsertImportedSpace(
  parsed: ParsedImportRow,
  caches: ImportCaches,
  session?: ClientSession,
): Promise<'upserted' | 'skipped'> {
  // Per-import caches: floor + existing-space findOne per row was an N+1 of
  // Atlas round trips on a 241-row sheet (second-pass perf audit).
  const floorKey = `${parsed.building._id.toString()}:${parsed.floorLevel}`;
  let floor = caches.floorByBuildingLevel.get(floorKey);
  if (floor == null) {
    floor =
      (await FloorModel.findOne(
        {
          buildingId: parsed.building._id,
          level: parsed.floorLevel,
        },
        null,
        session ? { session } : undefined,
      )) ?? undefined;
    if (floor == null) {
      [floor] = await FloorModel.create(
        [
          {
            buildingId: parsed.building._id,
            level: parsed.floorLevel,
            labelAr: parsed.floorLabelAr,
            sortOrder: FLOOR_LEVEL_SORT_ORDER[parsed.floorLevel],
            hasIdf: false,
            seededFromSource: false,
          },
        ],
        session ? { session } : undefined,
      );
    }
    if (floor != null) caches.floorByBuildingLevel.set(floorKey, floor);
  }
  const spaceKey = `${parsed.building._id.toString()}:${parsed.code}`;
  let existing = caches.spaceByBuildingCode.get(spaceKey);
  if (existing === undefined) {
    existing = await SpaceModel.findOne(
      {
        buildingId: parsed.building._id,
        code: parsed.code,
      },
      null,
      session ? { session } : undefined,
    );
    caches.spaceByBuildingCode.set(spaceKey, existing ?? null);
  }
  if (existing != null) {
    // User-edit preservation (FR-024): an import never overwrites a record
    // a user has already modified through the API. Import writes stamp
    // `importedAt` (R2-022) instead of `userModifiedAt`: the import channel
    // stays re-runnable, while a later seed run treats the record as
    // user-supplied and never overwrites it.
    if (existing.userModifiedAt != null) return 'skipped';
    existing.set({
      floorId: floor._id,
      rawCode: parsed.rawCode,
      nameAr: parsed.nameAr,
      spaceType: parsed.spaceType,
      studentCapacity: parsed.studentCapacity,
      areaSqm: parsed.areaSqm,
      attributes: parsed.attributes,
      peripheralsSummary: parsed.peripheralsSummary,
      importedAt: new Date(),
    });
    await existing.save(session ? { session } : undefined);
    return 'upserted';
  }
  const [createdSpace] = await SpaceModel.create(
    [
      {
        buildingId: parsed.building._id,
        floorId: floor._id,
        code: parsed.code,
        rawCode: parsed.rawCode,
        nameAr: parsed.nameAr,
        spaceType: parsed.spaceType,
        studentCapacity: parsed.studentCapacity,
        areaSqm: parsed.areaSqm,
        attributes: parsed.attributes,
        peripheralsSummary: parsed.peripheralsSummary,
        seededFromSource: false,
        importedAt: new Date(),
      },
    ],
    session ? { session } : undefined,
  );
  if (createdSpace != null) caches.spaceByBuildingCode.set(spaceKey, createdSpace);
  return 'upserted';
}

export async function importSpacesSurveyWorkbook(
  buffer: Buffer,
  explicitBuildingId?: string,
  session?: ClientSession,
): Promise<SpaceImportResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(422, 'VALIDATION_ERROR', 'تعذر قراءة ملف Excel — تأكد أنه ملف .xlsx سليم');
  }
  const worksheet = workbook.worksheets[0];
  if (worksheet == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'الملف لا يحتوي على أي ورقة عمل');
  }
  const columns = mapSurveyColumns(worksheet.getRow(1), worksheet.columnCount);
  if (columns == null) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'تعذر التعرف على أعمدة الملف — تأكد أن الملف بصيغة مسح الفراغات المعتمدة (عمود «رقم القاعة» والأعمدة الفنية)',
    );
  }
  const explicitBuilding =
    explicitBuildingId != null
      ? await BuildingModel.findById(
          explicitBuildingId,
          null,
          session ? { session } : undefined,
        )
      : null;
  if (explicitBuildingId != null && explicitBuilding == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'المبنى المحدد للاستيراد غير موجود');
  }

  const result: SpaceImportResult = {
    upsertedCount: 0,
    skippedUserModifiedCount: 0,
    warnings: [],
    rowErrors: [],
  };
  const seenCodes = new Set<string>();
  const importCaches: ImportCaches = {
    floorByBuildingLevel: new Map(),
    spaceByBuildingCode: new Map(),
  };
  const buildingByCodeCache = new Map<string, HydratedDocument<BuildingDocument> | null>();
  let carriedFloor: { level: FloorLevel; labelAr: string } | null = null;

  const rows: ExcelJS.Row[] = [];
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) rows.push(row);
  });

  for (const row of rows) {
    const rowNumber = row.number;
    const rawCodeCell = cellText(row, columns.code).trim();
    const nameCell = cellText(row, columns.name).trim();
    const rawAttributeCells = ROOM_ATTRIBUTE_KEYS.map((key) => {
      const matched = columns.attributes[key];
      if (matched == null) return '';
      // Building F's split داتاشو/بروجكتور columns merge into one value;
      // empty halves drop out so a fully empty pair stays `unknown`.
      return matched
        .map((column) => cellText(row, column))
        .filter((text) => text.trim() !== '')
        .join('|');
    });
    const isBlankRow =
      rawCodeCell === '' && nameCell === '' && rawAttributeCells.every((cell) => cell.trim() === '');
    if (isBlankRow) continue;

    // Building E stores the full code (E003) in the name column and only the
    // numeric part in the code column — mirror the seed parser (§4.4).
    const normalizedName = normalizeArabicText(nameCell).replace(/\s+/g, '').toUpperCase();
    const codeLooksNumericOnly = !/^[A-Za-z]/.test(normalizeArabicText(rawCodeCell));
    const rawCode =
      codeLooksNumericOnly && /^[A-Za-z]\d/.test(normalizedName) ? nameCell : rawCodeCell;
    const code = normalizeArabicText(rawCode).replace(/\s+/g, '').toUpperCase();
    if (code === '') {
      result.rowErrors.push({
        rowNumber,
        code: null,
        messageAr: `الصف ${rowNumber}: رقم القاعة مفقود — تم تخطي الصف`,
      });
      continue;
    }

    const floorText = cellText(row, columns.floor).trim();
    const parsedLevel = floorText === '' ? null : floorLevelFromText(floorText);
    if (floorText !== '' && parsedLevel == null) {
      result.rowErrors.push({
        rowNumber,
        code,
        messageAr: `الصف ${rowNumber} (${code}): تعذر تحديد الدور من القيمة «${floorText}» — تم تخطي الصف`,
      });
      continue;
    }
    const floor: { level: FloorLevel; labelAr: string } | null =
      parsedLevel != null
        ? {
            level: parsedLevel,
            labelAr:
              floorText === '' || /^\d+$/.test(floorText)
                ? CANONICAL_FLOOR_LABELS[parsedLevel]
                : floorText,
          }
        : carriedFloor;
    if (floor == null) {
      result.rowErrors.push({
        rowNumber,
        code,
        messageAr: `الصف ${rowNumber} (${code}): لا يمكن تحديد الدور — تم تخطي الصف`,
      });
      continue;
    }
    carriedFloor = floor;

    let building = explicitBuilding;
    if (building == null) {
      const buildingCode = code.charAt(0);
      if (!buildingByCodeCache.has(buildingCode)) {
        buildingByCodeCache.set(
          buildingCode,
          await BuildingModel.findOne(
            { code: buildingCode },
            null,
            session ? { session } : undefined,
          ),
        );
      }
      building = buildingByCodeCache.get(buildingCode) ?? null;
    }
    if (building == null) {
      result.rowErrors.push({
        rowNumber,
        code,
        messageAr: `الصف ${rowNumber} (${code}): لا يوجد مبنى مسجل بالرمز «${code.charAt(0)}» — تم تخطي الصف`,
      });
      continue;
    }

    const rawByKey = {} as Record<RoomAttributeKey, string>;
    ROOM_ATTRIBUTE_KEYS.forEach((key, index) => {
      rawByKey[key] = rawAttributeCells[index] ?? '';
    });

    // Column-shift rejection (research §4.4): a value from another column's
    // exclusive vocabulary means the row's cells shifted — skip it loudly.
    const shiftFindings = detectColumnShift(rawByKey);
    if (shiftFindings.length > 0) {
      const finding = shiftFindings[0]!;
      result.rowErrors.push({
        rowNumber,
        code,
        messageAr:
          `الصف ${rowNumber} (${code}): إزاحة في الأعمدة — قيمة «${finding.matchedValue}» ` +
          `في عمود ${ATTRIBUTE_LABEL_BY_KEY.get(finding.attributeKey) ?? finding.attributeKey} ` +
          `تخص عمود ${ATTRIBUTE_LABEL_BY_KEY.get(finding.ownerAttributeKey) ?? finding.ownerAttributeKey}؛ ` +
          'تم تخطي الصف لتجنب تداخل البيانات',
      });
      continue;
    }

    const typeText = cellText(row, columns.type);
    const effectiveNameCell = rawCode === nameCell ? '' : nameCell;
    const spaceType = mapSpaceType(typeText, effectiveNameCell, code);
    const nameAr =
      effectiveNameCell !== '' ? effectiveNameCell : `${code} — ${SPACE_TYPE_LABELS_AR[spaceType]}`;

    const attributes = {} as Record<RoomAttributeKey, RoomAttributeValue & { rawText?: string }>;
    for (const key of ROOM_ATTRIBUTE_KEYS) {
      const rawText = normalizeArabicText(rawByKey[key]);
      attributes[key] = {
        ...parseImportedAttributeValue(key, rawByKey[key], spaceType),
        ...(rawText === '' ? {} : { rawText }),
      };
    }

    // Building F has no name column and merges capacity/area into one cell
    // («48م» = area, «32 طالب» = capacity); other layouts keep them apart.
    const capacityCell = cellText(row, columns.capacity);
    let studentCapacity: number | null;
    let areaSqm: number | null;
    if (columns.name == null) {
      studentCapacity = capacityCell.includes('طالب') ? firstInteger(capacityCell) : null;
      areaSqm = capacityCell.includes('طالب') ? null : firstInteger(capacityCell);
    } else {
      studentCapacity = firstInteger(capacityCell);
      areaSqm = columns.area != null ? firstInteger(cellText(row, columns.area)) : null;
    }

    const seenKey = `${building._id.toString()}:${code}`;
    if (seenCodes.has(seenKey)) {
      result.warnings.push(`الكود ${code} مكرر داخل الملف (الصف ${rowNumber}) — تم تحديث نفس الفراغ`);
    }
    seenCodes.add(seenKey);

    const outcome = await upsertImportedSpace(
      {
        building,
        floorLevel: floor.level,
        floorLabelAr: floor.labelAr,
        code,
        rawCode,
        nameAr,
        spaceType,
        studentCapacity,
        areaSqm,
        attributes,
        peripheralsSummary: extractPeripheralsSummary({
          computersText: rawByKey.lecturerLabComputers,
          notesText: rawByKey.additionalNotes,
          spaceType,
        }),
      },
      importCaches,
      session,
    );
    if (outcome === 'upserted') result.upsertedCount += 1;
    else result.skippedUserModifiedCount += 1;
  }

  return result;
}

export interface SpaceSurveyExportRow {
  buildingCode: string;
  floorLabelAr: string;
  code: string;
  nameAr: string;
  spaceType: SpaceType;
  studentCapacity: number | null;
  areaSqm: number | null;
  attributes: Partial<Record<RoomAttributeKey, RoomAttributeValue>>;
}

export function spaceAttributeCellText(
  key: RoomAttributeKey,
  value: RoomAttributeValue | undefined,
): string {
  if (key === 'additionalNotes' && value?.specNote != null && value.specNote !== '') {
    return value.specNote;
  }
  const label = ROOM_ATTRIBUTE_STATE_BADGES[value?.state ?? 'unknown'].labelAr;
  if (value == null) return label;
  const details: string[] = [];
  if (value.quantity != null && value.quantity !== 1) details.push(`العدد: ${value.quantity}`);
  if (value.sizeInches != null) details.push(`${value.sizeInches} بوصة`);
  if (value.specNote != null && value.specNote !== '') details.push(value.specNote);
  return details.length === 0 ? label : `${label} — ${details.join(' — ')}`;
}

/**
 * Loads the export rows behind GET /api/spaces/export-excel and the
 * `spaces-survey` official report (T064) — one assembly, two channels.
 */
export async function loadSpaceSurveyExportRows(
  buildingId?: string,
): Promise<SpaceSurveyExportRow[]> {
  const filter: Record<string, unknown> = { isArchived: false };
  if (buildingId != null) filter.buildingId = buildingId;
  const [spaces, names] = await Promise.all([
    SpaceModel.find(filter)
      .sort({ code: 1 })
      .select('buildingId floorId code nameAr spaceType studentCapacity areaSqm attributes')
      .lean(),
    getReferenceNameMaps(),
  ]);
  return spaces.map((space) => ({
    buildingCode: names.buildingCodeById.get(space.buildingId.toString()) ?? '',
    floorLabelAr: names.floorLabelById.get(space.floorId.toString()) ?? '',
    code: space.code,
    nameAr: space.nameAr,
    spaceType: space.spaceType,
    studentCapacity: space.studentCapacity,
    areaSqm: space.areaSqm,
    attributes: space.attributes,
  }));
}

/** The `spaces-survey` workbook builder behind GET /api/spaces/export-excel. */
export async function buildSpacesSurveyWorkbookBuffer(
  rows: readonly SpaceSurveyExportRow[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('مسح الفراغات', { views: [{ rightToLeft: true }] });
  const headerRow = sheet.addRow([
    'المبنى',
    'الدور',
    'رقم القاعة',
    'اسم الفراغ',
    'النوع',
    'عدد الطلاب',
    'المساحة (م²)',
    ...ROOM_ATTRIBUTES.map((attribute) => attribute.labelAr),
  ]);
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04143B' } };
    cell.font = { name: 'Cairo', bold: true, color: { argb: 'FFFFFFFF' } };
  });
  for (const row of rows) {
    sheet.addRow([
      row.buildingCode,
      row.floorLabelAr,
      row.code,
      row.nameAr,
      SPACE_TYPE_LABELS_AR[row.spaceType],
      row.studentCapacity ?? '',
      row.areaSqm ?? '',
      ...ROOM_ATTRIBUTE_KEYS.map((key) => spaceAttributeCellText(key, row.attributes[key])),
    ]);
  }
  sheet.columns.forEach((column) => {
    column.width = 18;
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as unknown as Uint8Array);
}
