import ExcelJS from 'exceljs';
import type { ClientSession, Types } from 'mongoose';
import { parsePointStatusText, type HandoverPointImportResult } from 'shared';
import { AppError } from '../middleware/error-handler.js';
import { BuildingModel } from '../models/building.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { SpaceModel } from '../models/space.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { UserModel } from '../models/user.model.js';
import { VendorModel } from '../models/vendor.model.js';

// Bulk Handover Points import (T057, contracts/rest-api.md §4). The workbook
// header row names columns in English keys: code, titleAr, buildingCode,
// systemCode, and optionally spaceCode, floorLabelAr is derived from the
// space, assignedInspectorUsername, responsibleVendorCode, descriptionAr.
// Rows are addressed by column letter via the header map (never by sparse
// cell position), and every bad row is reported with its Excel row number.

const REQUIRED_COLUMNS = ['code', 'titlear', 'buildingcode', 'systemcode'] as const;

function cellText(row: ExcelJS.Row, columnIndex: number | undefined): string {
  if (columnIndex == null) return '';
  const value = row.getCell(columnIndex).value;
  if (value == null) return '';
  if (typeof value === 'object' && 'text' in value) return String(value.text ?? '').trim();
  return String(value).trim();
}

function mapColumns(headerRow: ExcelJS.Row, columnCount: number): Map<string, number> | null {
  const columns = new Map<string, number>();
  for (let index = 1; index <= columnCount; index += 1) {
    const heading = cellText(headerRow, index).toLowerCase().replace(/\s+/g, '');
    if (heading.length > 0) columns.set(heading, index);
  }
  return REQUIRED_COLUMNS.every((column) => columns.has(column)) ? columns : null;
}

export async function importHandoverPointsWorkbook(
  buffer: Buffer,
  session?: ClientSession,
): Promise<HandoverPointImportResult> {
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
  const columns = mapColumns(worksheet.getRow(1), worksheet.columnCount);
  if (columns == null) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'تعذر التعرف على أعمدة الملف — الأعمدة المطلوبة: code, titleAr, buildingCode, systemCode',
    );
  }

  const [buildings, systems, vendors, users] = await Promise.all([
    BuildingModel.find({}, null, session ? { session } : undefined).select('code').lean(),
    SystemCategoryModel.find({}, null, session ? { session } : undefined).select('code').lean(),
    VendorModel.find({}, null, session ? { session } : undefined).select('code').lean(),
    UserModel.find(
      { role: 'inspector', isActive: true },
      null,
      session ? { session } : undefined,
    )
      .select('username')
      .lean(),
  ]);
  const buildingIdByCode = new Map(buildings.map((b) => [b.code, b._id]));
  const systemIdByCode = new Map(systems.map((s) => [s.code, s._id]));
  const vendorIdByCode = new Map(vendors.map((v) => [v.code, v._id]));
  const inspectorIdByUsername = new Map(users.map((u) => [u.username, u._id]));

  const result: HandoverPointImportResult = { createdCount: 0, rowErrors: [] };
  const seenCodes = new Set<string>();
  const rows: { row: ExcelJS.Row; rowNumber: number }[] = [];
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) rows.push({ row, rowNumber });
  });

  // R2-005: an approved plan locks its (building, system) scope against every
  // point mutation, imports included. Preflight the whole sheet before the
  // first insert so a locked row can never leave partially-created points
  // behind (especially on standalone MongoDB, where the audited fallback
  // cannot roll a transaction back).
  const approvedPlans = await HandoverPlanModel.find(
    { approvalStatus: 'approved' },
    null,
    session ? { session } : undefined,
  )
    .select('buildingId systemId')
    .lean();
  const lockedPairs = new Set(
    approvedPlans.map((plan) => `${plan.buildingId.toString()}:${plan.systemId.toString()}`),
  );
  for (const { row } of rows) {
    const rowBuildingId = buildingIdByCode.get(cellText(row, columns.get('buildingcode')));
    const rowSystemId = systemIdByCode.get(cellText(row, columns.get('systemcode')));
    if (
      rowBuildingId != null &&
      rowSystemId != null &&
      lockedPairs.has(`${rowBuildingId.toString()}:${rowSystemId.toString()}`)
    ) {
      throw new AppError(
        409,
        'LOCKED_SCOPE',
        'يتضمن الملف صفوفاً في نطاق مقفل باعتماد نهائي — لا يمكن استيراد نقاط إليه',
      );
    }
  }

  // Prefetch duplicate-check + space lookups for the whole sheet: per-row
  // findOne was 2 Atlas round trips per row (second-pass perf audit).
  const sheetCodes = rows
    .map(({ row }) => cellText(row, columns.get('code')))
    .filter((code) => code.length > 0);
  const sheetSpaceCodes = [
    ...new Set(
      rows.map(({ row }) => cellText(row, columns.get('spacecode'))).filter((c) => c.length > 0),
    ),
  ];
  const [existingPoints, sheetSpaces] = await Promise.all([
    sheetCodes.length === 0
      ? Promise.resolve([])
      : HandoverPointModel.find({ code: { $in: sheetCodes } }, null, session ? { session } : undefined)
          .select('code')
          .lean(),
    sheetSpaceCodes.length === 0
      ? Promise.resolve([])
      : SpaceModel.find({ code: { $in: sheetSpaceCodes } }, null, session ? { session } : undefined)
          .select('buildingId floorId code')
          .lean(),
  ]);
  const existingPointCodes = new Set(existingPoints.map((point) => point.code));
  const spaceByBuildingAndCode = new Map(
    sheetSpaces.map((space) => [`${space.buildingId.toString()}:${space.code}`, space]),
  );

  for (const { row, rowNumber } of rows) {
    const code = cellText(row, columns.get('code'));
    const fail = (messageAr: string): void => {
      result.rowErrors.push({ rowNumber, code: code.length > 0 ? code : null, messageAr });
    };
    if (code.length === 0) {
      fail('كود نقطة الاستلام فارغ');
      continue;
    }
    if (seenCodes.has(code)) {
      fail('كود مكرر داخل نفس الملف');
      continue;
    }
    seenCodes.add(code);
    const titleAr = cellText(row, columns.get('titlear'));
    if (titleAr.length === 0) {
      fail('عنوان نقطة الاستلام فارغ');
      continue;
    }
    const buildingId = buildingIdByCode.get(cellText(row, columns.get('buildingcode')));
    if (buildingId == null) {
      fail('كود المبنى غير معروف');
      continue;
    }
    const systemId = systemIdByCode.get(cellText(row, columns.get('systemcode')));
    if (systemId == null) {
      fail('كود النظام غير معروف');
      continue;
    }
    const spaceCode = cellText(row, columns.get('spacecode'));
    let spaceId: Types.ObjectId | undefined;
    let floorId: Types.ObjectId | undefined;
    if (spaceCode.length > 0) {
      const space = spaceByBuildingAndCode.get(`${buildingId.toString()}:${spaceCode}`);
      if (space == null) {
        fail('كود الفراغ غير معروف داخل هذا المبنى');
        continue;
      }
      spaceId = space._id;
      floorId = space.floorId;
    }
    const inspectorUsername = cellText(row, columns.get('assignedinspectorusername'));
    let assignedInspectorId: Types.ObjectId | undefined;
    if (inspectorUsername.length > 0) {
      assignedInspectorId = inspectorIdByUsername.get(inspectorUsername);
      if (assignedInspectorId == null) {
        fail('اسم مستخدم المهندس المعيّن غير معروف');
        continue;
      }
    }
    const vendorCode = cellText(row, columns.get('responsiblevendorcode'));
    let responsibleVendorId: Types.ObjectId | undefined;
    if (vendorCode.length > 0) {
      responsibleVendorId = vendorIdByCode.get(vendorCode);
      if (responsibleVendorId == null) {
        fail('كود المقاول المسؤول غير معروف');
        continue;
      }
    }
    if (existingPointCodes.has(code)) {
      fail('توجد نقطة استلام بهذا الكود بالفعل');
      continue;
    }
    // Imported descriptions carrying the legacy three-status segment land
    // in the proper fields, exactly like the read-time backfill.
    const rawDescription = cellText(row, columns.get('descriptionar'));
    const parsed = parsePointStatusText(rawDescription);
    await HandoverPointModel.create(
      [
        {
          code,
          buildingId,
          systemId,
          floorId,
          spaceId,
          titleAr,
          descriptionAr: parsed?.remainingDescriptionAr ?? rawDescription,
          assignedInspectorId: assignedInspectorId ?? null,
          responsibleVendorId: responsibleVendorId ?? null,
          status: 'pending',
          handoverStatus: parsed?.handoverStatus ?? null,
          readinessStatus: parsed?.readinessStatus ?? null,
          operationStatus: parsed?.operationStatus ?? null,
          revision: 1,
        },
      ],
      session ? { session } : undefined,
    );
    result.createdCount += 1;
  }
  return result;
}
