import ExcelJS from 'exceljs';
import type { ClientSession, HydratedDocument } from 'mongoose';
import {
  EQUIPMENT_STATUSES,
  EQUIPMENT_STATUS_BADGES,
  MOHESR_EQUIPMENT_CATEGORIES,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_AR,
  MOHESR_EQUIPMENT_CATEGORY_LABELS_EN,
  type EquipmentImportResult,
  type EquipmentStatus,
  type EquipmentSummary,
  type MohesrEquipmentCategory,
} from 'shared';
import { AppError } from '../middleware/error-handler.js';
import { BuildingModel } from '../models/building.model.js';
import { computeEquipmentSummary } from './equipment-summary.service.js';
import { getReferenceNameMaps } from './reference-cache.js';
import { ReadinessAssessmentModel } from '../models/readiness-assessment.model.js';
import {
  DcReadinessItemModel,
  type DcReadinessItemDocument,
} from '../models/dc-readiness-item.model.js';
import {
  EquipmentItemModel,
  type EquipmentItemDocument,
} from '../models/equipment-item.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { VendorModel, type VendorDocument } from '../models/vendor.model.js';
import {
  cellTextByLetter,
  equipmentWorksheetOf,
  parseDcReadinessRow,
  parseSectionBRow,
  type ParsedDcReadinessItem,
  type ParsedEquipmentItem,
} from '../seed/parse-equipment-xlsx.js';

// MOHESR equipment Excel import/export (T052, research §4.5). The importer
// reads the SAME official workbook layout as the seed (column-letter
// addressing, row-keyed Section B categories, placeholder guards, Clarification
// 1 status mapping) with two deliberate differences from the seed: a malformed
// row is collected into rowErrors instead of failing the whole run, and a
// record a user already edited (userModifiedAt !== null) is NEVER overwritten.

const SECTION_A_FIRST_ROW = 5;
const SECTION_A_LAST_ROW = 11;
const SECTION_B_FIRST_ROW = 16;
const SECTION_B_LAST_ROW = 48;
const DATA_COLUMNS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const;

function isBlankDataRow(row: ExcelJS.Row): boolean {
  return DATA_COLUMNS.every((letter) => cellTextByLetter(row, letter) === '');
}

function resolveVendorByCode(
  vendorCode: string | null,
  vendorsByCode: Map<string, VendorDocument>,
  warnings: string[],
): string | null {
  if (vendorCode == null) return null;
  const vendor = vendorsByCode.get(vendorCode);
  if (vendor == null) {
    warnings.push(`المقاول «${vendorCode}» غير مسجل في الدليل — تُرك الحقل فارغاً`);
    return null;
  }
  return vendor._id.toString();
}

async function upsertImportedDcItem(
  parsed: ParsedDcReadinessItem,
  vendorsByCode: Map<string, VendorDocument>,
  existingBySystemKey: Map<string, HydratedDocument<DcReadinessItemDocument>>,
  result: EquipmentImportResult,
  session?: ClientSession,
): Promise<void> {
  const responsibleVendorId = resolveVendorByCode(
    parsed.responsibleVendorCode,
    vendorsByCode,
    result.warnings,
  );
  const existing = existingBySystemKey.get(parsed.systemKey);
  if (existing == null) {
    const [created] = await DcReadinessItemModel.create(
      [
        {
          systemKey: parsed.systemKey,
          nameEn: parsed.nameEn,
          nameAr: parsed.nameAr,
          description: parsed.description,
          status: parsed.status,
          rawSourceStatus: parsed.rawSourceStatus,
          notesFlagBlocker: parsed.notesFlagBlocker,
          responsibleVendorId,
          expectedDate: parsed.expectedDate,
          rawExpectedDateNote: parsed.rawExpectedDateNote,
          notes: parsed.notes,
          seededFromSource: false,
          importedAt: new Date(),
        },
      ],
      session ? { session } : undefined,
    );
    if (created != null) existingBySystemKey.set(parsed.systemKey, created);
    result.dcUpdatedCount += 1;
    return;
  }
  // User-edit preservation (FR-024): imports never overwrite a record a
  // user has already modified through the API.
  if (existing.userModifiedAt != null) {
    result.dcSkippedUserModifiedCount += 1;
    return;
  }
  existing.set({
    nameEn: parsed.nameEn,
    nameAr: parsed.nameAr,
    description: parsed.description,
    status: parsed.status,
    rawSourceStatus: parsed.rawSourceStatus,
    notesFlagBlocker: parsed.notesFlagBlocker,
    responsibleVendorId,
    expectedDate: parsed.expectedDate,
    rawExpectedDateNote: parsed.rawExpectedDateNote,
    notes: parsed.notes,
    importedAt: new Date(),
  });
  await existing.save(session ? { session } : undefined);
  result.dcUpdatedCount += 1;
}

async function upsertImportedEquipmentItem(
  parsed: ParsedEquipmentItem,
  context: {
    buildingIdByCode: Map<string, string>;
    systemIdByCode: Map<string, string>;
    vendorsByCode: Map<string, VendorDocument>;
    existingBySeedKey: Map<string, HydratedDocument<EquipmentItemDocument>>;
  },
  result: EquipmentImportResult,
  session?: ClientSession,
): Promise<void> {
  const buildingId = context.buildingIdByCode.get(parsed.buildingCode);
  const systemId = context.systemIdByCode.get(parsed.systemCode);
  if (buildingId == null || systemId == null) {
    result.rowErrors.push({
      rowNumber: parsed.sourceRowNumber,
      messageAr: `الصف ${parsed.sourceRowNumber}: المبنى أو النظام المرتبط غير مسجل في المنصة — تم تخطي الصف`,
    });
    return;
  }
  const responsibleVendorId = resolveVendorByCode(
    parsed.responsibleVendorCode,
    context.vendorsByCode,
    result.warnings,
  );
  const existing = context.existingBySeedKey.get(parsed.seedKey);
  if (existing != null) {
    if (existing.userModifiedAt != null) {
      result.skippedUserModifiedCount += 1;
      return;
    }
    existing.set({
      itemCode: parsed.itemCode,
      mohesrCategory: parsed.mohesrCategory,
      buildingId,
      systemId,
      description: parsed.description,
      quantity: parsed.quantity,
      rackTotalU: parsed.rackTotalU,
      proposedDeliveryDate: parsed.proposedDeliveryDate,
      currentExpectedDate: parsed.currentExpectedDate,
      status: parsed.status,
      rawSourceStatus: parsed.rawSourceStatus,
      responsibleVendorId,
      notes: parsed.notes,
      importedAt: new Date(),
    });
    await existing.save(session ? { session } : undefined);
    result.updatedCount += 1;
    return;
  }
  const [createdItem] = await EquipmentItemModel.create(
    [
      {
        seedKey: parsed.seedKey,
        itemCode: parsed.itemCode,
        mohesrCategory: parsed.mohesrCategory,
        buildingId,
        systemId,
        description: parsed.description,
        quantity: parsed.quantity,
        rackTotalU: parsed.rackTotalU,
        proposedDeliveryDate: parsed.proposedDeliveryDate,
        currentExpectedDate: parsed.currentExpectedDate,
        warrantyOrLicenseExpiry: null,
        status: parsed.status,
        rawSourceStatus: parsed.rawSourceStatus,
        responsibleVendorId,
        notes: parsed.notes,
        seededFromSource: false,
        importedAt: new Date(),
      },
    ],
    session ? { session } : undefined,
  );
  if (createdItem != null) context.existingBySeedKey.set(parsed.seedKey, createdItem);
  result.createdCount += 1;
}

export async function importEquipmentWorkbook(
  buffer: Buffer,
  session?: ClientSession,
): Promise<EquipmentImportResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(422, 'VALIDATION_ERROR', 'تعذر قراءة ملف Excel — تأكد أنه ملف .xlsx سليم');
  }
  const worksheet = equipmentWorksheetOf(workbook);
  if (worksheet == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'الملف لا يحتوي على ورقة «Equipment Data»');
  }

  const result: EquipmentImportResult = {
    createdCount: 0,
    updatedCount: 0,
    skippedUserModifiedCount: 0,
    dcUpdatedCount: 0,
    dcSkippedUserModifiedCount: 0,
    warnings: [],
    rowErrors: [],
  };

  // Prefetch existing rows once: per-row findOne was an N+1 of Atlas round
  // trips (second-pass audit). Both collections are small and bounded.
  const [vendors, buildings, systems, existingDcItems, existingEquipment] = await Promise.all([
    VendorModel.find({}, null, session ? { session } : undefined),
    BuildingModel.find({}, null, session ? { session } : undefined),
    SystemCategoryModel.find({}, null, session ? { session } : undefined),
    DcReadinessItemModel.find({}, null, session ? { session } : undefined),
    EquipmentItemModel.find({}, null, session ? { session } : undefined),
  ]);
  const existingDcBySystemKey = new Map(existingDcItems.map((item) => [item.systemKey, item]));
  const existingBySeedKey = new Map(
    existingEquipment
      .filter((item) => item.seedKey != null)
      .map((item) => [item.seedKey as string, item]),
  );
  const vendorsByCode = new Map(vendors.map((vendor) => [vendor.code, vendor]));
  const context = {
    buildingIdByCode: new Map(buildings.map((building) => [building.code, building._id.toString()])),
    systemIdByCode: new Map(systems.map((system) => [system.code, system._id.toString()])),
    vendorsByCode,
    existingBySeedKey,
  };

  for (let rowNumber = SECTION_A_FIRST_ROW; rowNumber <= SECTION_A_LAST_ROW; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    if (isBlankDataRow(row)) continue;
    const parsed = parseDcReadinessRow(row);
    if (parsed == null) {
      result.rowErrors.push({
        rowNumber,
        messageAr: `الصف ${rowNumber} (القسم أ): اسم النظام غير معروف في سجل الأنظمة المعتمد — تم تخطي الصف`,
      });
      continue;
    }
    await upsertImportedDcItem(parsed, vendorsByCode, existingDcBySystemKey, result, session);
  }

  const sequenceByBuilding: Record<string, number> = {};
  for (let rowNumber = SECTION_B_FIRST_ROW; rowNumber <= SECTION_B_LAST_ROW; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    if (isBlankDataRow(row)) continue;
    let parsed: ParsedEquipmentItem;
    try {
      parsed = parseSectionBRow(row, rowNumber, sequenceByBuilding);
    } catch (err) {
      result.rowErrors.push({
        rowNumber,
        messageAr: err instanceof Error ? err.message : `الصف ${rowNumber}: خطأ غير متوقع`,
      });
      continue;
    }
    await upsertImportedEquipmentItem(parsed, context, result, session);
  }

  return result;
}

// ---------------------------------------------------------------------------
// Bilingual MOHESR export (the `mohesr-equipment` workbook builder behind
// GET /api/equipment/export-excel): University Profile + Equipment Data
// (Section A & B in the official layout) + Summary matrix sheets.
// ---------------------------------------------------------------------------

export interface MohesrEquipmentExportData {
  universityProfile: EquipmentSummary['universityProfile'];
  dcRows: Array<{
    nameEn: string;
    nameAr: string;
    description: string;
    status: EquipmentStatus;
    vendorName: string;
    expectedDate: Date | null;
    notes: string;
  }>;
  equipmentRows: Array<{
    itemCode: string;
    category: MohesrEquipmentCategory;
    buildingLabel: string;
    description: string;
    proposedDeliveryDate: Date | null;
    quantity: number;
    status: EquipmentStatus;
    vendorName: string;
    currentExpectedDate: Date | null;
    warrantyOrLicenseExpiry: Date | null;
    notes: string;
  }>;
  summary: EquipmentSummary;
}

const NAVY_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04143B' } } as const;
const NAVY_HEADER_FONT = { name: 'Cairo', bold: true, color: { argb: 'FFFFFFFF' } } as const;

// Canonical English status labels for the official sheet; the Arabic badge
// label rides alongside in the Summary sheet.
export const EQUIPMENT_STATUS_LABELS_EN: Record<EquipmentStatus, string> = {
  not_delivered: 'Not delivered',
  delivered_not_installed: 'Delivered but not installed',
  delivered_not_approved: 'Delivered but not approved',
  partially_operating: 'Partially Operating',
  operating: 'Operating',
};

function styleHeaderRow(row: ExcelJS.Row): void {
  row.eachCell((cell) => {
    cell.fill = { ...NAVY_FILL };
    cell.font = { ...NAVY_HEADER_FONT };
  });
}

function addProfileSheet(workbook: ExcelJS.Workbook, data: MohesrEquipmentExportData): void {
  const sheet = workbook.addWorksheet('University Profile', { views: [{ rightToLeft: true }] });
  const titleRow = sheet.addRow(['ملف الجامعة — University Profile']);
  titleRow.font = { name: 'Cairo', bold: true, size: 14, color: { argb: 'FF04143B' } };
  const profile = data.universityProfile;
  const rows: Array<[string, string, string]> = [
    ['University Name', 'اسم الجامعة', profile?.universityName ?? ''],
    ['University Type', 'نوع الجامعة', profile?.universityType ?? ''],
    ['Assessment Date', 'تاريخ التقييم', profile?.assessmentDate ?? ''],
  ];
  for (const [labelEn, labelAr, value] of rows) sheet.addRow([labelEn, labelAr, value]);
  sheet.columns.forEach((column) => {
    column.width = 28;
  });
}

function addEquipmentDataSheet(workbook: ExcelJS.Workbook, data: MohesrEquipmentExportData): void {
  const sheet = workbook.addWorksheet('Equipment Data');
  const titleRow = sheet.addRow(['Equipment & Items Survey — Status / حصر حالة الأجهزة والمعدات']);
  titleRow.font = { name: 'Cairo', bold: true, size: 13, color: { argb: 'FF04143B' } };
  sheet.addRow(['Section A — Data Center Readiness (Electromechanical) / القسم أ — جاهزية مركز البيانات']);
  styleHeaderRow(
    sheet.addRow([
      'System / النظام',
      'Description / الوصف',
      'Status / الحالة',
      'Responsible Party / الجهة المسؤولة',
      'Current Expected Date / تاريخ الإنجاز المتوقع',
      'Notes / ملاحظات',
    ]),
  );
  for (const row of data.dcRows) {
    sheet.addRow([
      `${row.nameEn} / ${row.nameAr}`,
      row.description,
      EQUIPMENT_STATUS_LABELS_EN[row.status],
      row.vendorName,
      row.expectedDate ?? '',
      row.notes,
    ]);
  }
  sheet.addRow([]);
  sheet.addRow(['Section B — Equipment Inventory / القسم ب — جرد الأجهزة والمعدات']);
  styleHeaderRow(
    sheet.addRow([
      'Item Code / كود البند',
      'Building / المبنى',
      'Description / الوصف',
      'Proposed Delivery Date / تاريخ التسليم المقترح',
      'Qty / الكمية',
      'Status / الحالة',
      'Responsible Party / الجهة المسؤولة',
      'Current Expected Date / تاريخ الإنجاز المتوقع',
      'Warranty / License Expiry / انتهاء الضمان أو الترخيص',
      'Notes / ملاحظات',
    ]),
  );
  for (const row of data.equipmentRows) {
    sheet.addRow([
      row.itemCode,
      row.buildingLabel,
      row.description,
      row.proposedDeliveryDate ?? '',
      row.quantity,
      EQUIPMENT_STATUS_LABELS_EN[row.status],
      row.vendorName,
      row.currentExpectedDate ?? '',
      row.warrantyOrLicenseExpiry ?? '',
      row.notes,
    ]);
  }
  sheet.columns.forEach((column) => {
    column.width = 22;
  });
}

function addSummarySheet(workbook: ExcelJS.Workbook, summary: EquipmentSummary): void {
  const sheet = workbook.addWorksheet('Summary', { views: [{ rightToLeft: true }] });
  styleHeaderRow(
    sheet.addRow([
      'Category / الفئة',
      ...EQUIPMENT_STATUSES.map(
        (status) => `${EQUIPMENT_STATUS_LABELS_EN[status]} / ${EQUIPMENT_STATUS_BADGES[status].labelAr}`,
      ),
      'Total / الإجمالي',
    ]),
  );
  for (const category of MOHESR_EQUIPMENT_CATEGORIES) {
    sheet.addRow([
      `${MOHESR_EQUIPMENT_CATEGORY_LABELS_EN[category]} / ${MOHESR_EQUIPMENT_CATEGORY_LABELS_AR[category]}`,
      ...EQUIPMENT_STATUSES.map((status) => summary.matrix[category][status]),
      summary.categoryTotals[category],
    ]);
  }
  const totalsRow = sheet.addRow([
    'Total / الإجمالي',
    ...EQUIPMENT_STATUSES.map((status) => summary.statusTotals[status]),
    summary.grandTotal,
  ]);
  totalsRow.font = { name: 'Cairo', bold: true };
  sheet.addRow([]);
  sheet.addRow(['Expired Licences (overlay) / تراخيص منتهية (مؤشر إضافي)', summary.expiredLicensesOverlay]);
  sheet.addRow([
    'Section A systems with issues / أنظمة القسم أ ذات مشكلات',
    `${summary.sectionA.issuesCount} / ${summary.sectionA.totalSystems}`,
  ]);
  sheet.columns.forEach((column) => {
    column.width = 24;
  });
}

export async function buildMohesrEquipmentWorkbookBuffer(
  data: MohesrEquipmentExportData,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addProfileSheet(workbook, data);
  addEquipmentDataSheet(workbook, data);
  addSummarySheet(workbook, data.summary);
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as unknown as Uint8Array);
}

/**
 * Loads the export data behind GET /api/equipment/export-excel and the
 * `mohesr-equipment` official report (T064) — one assembly, two channels.
 * The optional vendorId produces the contractor-filtered variant: rows and
 * summary figures alike cover only that contractor's items.
 */
export async function loadMohesrEquipmentExportData(
  vendorId?: string,
): Promise<MohesrEquipmentExportData> {
  const itemFilter: Record<string, unknown> = { isArchived: false };
  const dcFilter: Record<string, unknown> = {};
  if (vendorId != null) {
    itemFilter.responsibleVendorId = vendorId;
    dcFilter.responsibleVendorId = vendorId;
  }
  // Lean rows + cached label maps; the summary is computed from these same
  // rows instead of loadEquipmentSummary refetching items/DC items a second
  // time (second-pass perf audit: was 8 queries, now 3 + cache).
  const [items, dcItems, names, assessment] = await Promise.all([
    EquipmentItemModel.find(itemFilter).sort({ itemCode: 1 }).lean(),
    DcReadinessItemModel.find(dcFilter).lean(),
    getReferenceNameMaps(),
    ReadinessAssessmentModel.findOne().select('universityInfo').lean(),
  ]);
  const summary = computeEquipmentSummary(items, dcItems, assessment, 'items');
  const vendorNameById = names.vendorNameById;
  const vendorNameOf = (responsibleVendorId: { toString(): string } | null | undefined): string =>
    responsibleVendorId != null
      ? (vendorNameById.get(responsibleVendorId.toString()) ?? '')
      : '';
  return {
    universityProfile: summary.universityProfile,
    dcRows: dcItems.map((item) => ({
      nameEn: item.nameEn,
      nameAr: item.nameAr,
      description: item.description,
      status: item.status,
      vendorName: vendorNameOf(item.responsibleVendorId),
      expectedDate: item.expectedDate,
      notes: item.notes,
    })),
    equipmentRows: items.map((item) => {
      const buildingCode = names.buildingCodeById.get(item.buildingId.toString());
      return {
        itemCode: item.itemCode,
        category: item.mohesrCategory,
        buildingLabel:
          buildingCode == null
            ? ''
            : buildingCode === 'DC'
              ? 'Data Center'
              : (names.buildingNameById.get(item.buildingId.toString()) ?? ''),
        description: item.description,
        proposedDeliveryDate: item.proposedDeliveryDate,
        quantity: item.quantity,
        status: item.status,
        vendorName: vendorNameOf(item.responsibleVendorId),
        currentExpectedDate: item.currentExpectedDate,
        warrantyOrLicenseExpiry: item.warrantyOrLicenseExpiry,
        notes: item.notes,
      };
    }),
    summary,
  };
}
