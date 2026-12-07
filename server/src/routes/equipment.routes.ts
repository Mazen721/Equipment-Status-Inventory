import { Router, type Request } from 'express';
import mongoose, { type HydratedDocument } from 'mongoose';
import multer from 'multer';
import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  archiveToggleSchema,
  createEquipmentItemSchema,
  updateEquipmentItemSchema,
  type EquipmentItem,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { BuildingModel } from '../models/building.model.js';
import { DcReadinessItemModel } from '../models/dc-readiness-item.model.js';
import {
  EquipmentItemModel,
  computeIsLicenseExpired,
  type EquipmentItemDocument,
} from '../models/equipment-item.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { VendorModel } from '../models/vendor.model.js';
import { recordAuditEntry, runAudited } from '../services/audit.service.js';
import { loadEquipmentSummary } from '../services/equipment-summary.service.js';
import {
  buildMohesrEquipmentWorkbookBuffer,
  importEquipmentWorkbook,
  type MohesrEquipmentExportData,
} from '../services/excel-equipment.service.js';
import { actorOf } from './systems.routes.js';

export const equipmentRouter = Router();

const equipmentQuerySchema = z.object({
  mohesrCategory: z.enum(MOHESR_EQUIPMENT_CATEGORIES).optional(),
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  licenseExpiredOnly: z.coerce.boolean().default(false),
  expiringSoon: z.coerce.boolean().default(false),
  buildingId: z.string().min(1).optional(),
  systemId: z.string().min(1).optional(),
  vendorId: z.string().min(1).optional(),
  includeArchived: z.coerce.boolean().default(false),
});

const summaryQuerySchema = z.object({
  mode: z.enum(['items', 'units']).default('items'),
});

export function toEquipmentDTO(item: EquipmentItemDocument): EquipmentItem {
  return {
    id: item._id.toString(),
    seedKey: item.seedKey,
    itemCode: item.itemCode,
    mohesrCategory: item.mohesrCategory,
    buildingId: item.buildingId.toString(),
    floorId: item.floorId?.toString(),
    spaceId: item.spaceId?.toString(),
    mapPosition:
      item.mapPosition == null
        ? undefined
        : {
            floorPlanId: item.mapPosition.floorPlanId?.toString(),
            pageNumber: item.mapPosition.pageNumber,
            xPercent: item.mapPosition.xPercent,
            yPercent: item.mapPosition.yPercent,
          },
    systemId: item.systemId.toString(),
    description: item.description,
    quantity: item.quantity,
    rackTotalU: item.rackTotalU,
    rackFreeU: item.rackFreeU,
    proposedDeliveryDate: item.proposedDeliveryDate,
    currentExpectedDate: item.currentExpectedDate,
    warrantyOrLicenseExpiry: item.warrantyOrLicenseExpiry,
    status: item.status,
    rawSourceStatus: item.rawSourceStatus,
    responsibleVendorId: item.responsibleVendorId?.toString(),
    notes: item.notes,
    // Derived overlay (DESIGN.md §9.3): computed at read time; the stored
    // status is returned untouched alongside it.
    isLicenseExpired: computeIsLicenseExpired(item.warrantyOrLicenseExpiry),
    isArchived: item.isArchived,
    archivedAt: item.archivedAt,
    archivedById: item.archivedById?.toString(),
    seededFromSource: item.seededFromSource,
    userModifiedAt: item.userModifiedAt,
  };
}

async function findEquipmentOr404(
  id: string | string[],
): Promise<HydratedDocument<EquipmentItemDocument>> {
  const item = await EquipmentItemModel.findById(id);
  if (item == null) throw notFoundError('بند الأجهزة المطلوب غير موجود');
  return item;
}

async function assertReferencesExist(input: {
  buildingId?: string;
  systemId?: string;
  responsibleVendorId?: string | null;
}): Promise<void> {
  if (input.buildingId != null) {
    const building = await BuildingModel.findById(input.buildingId);
    if (building == null) throw new AppError(422, 'VALIDATION_ERROR', 'المبنى المرتبط غير موجود');
  }
  if (input.systemId != null) {
    const system = await SystemCategoryModel.findById(input.systemId);
    if (system == null) throw new AppError(422, 'VALIDATION_ERROR', 'النظام المرتبط غير موجود');
  }
  if (input.responsibleVendorId != null) {
    const vendor = await VendorModel.findById(input.responsibleVendorId);
    if (vendor == null) throw new AppError(422, 'VALIDATION_ERROR', 'المقاول المسؤول غير موجود');
  }
}

function assertRackCapacity(rackTotalU?: number, rackFreeU?: number): void {
  if (rackTotalU != null && rackFreeU != null && rackFreeU > rackTotalU) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'السعة الحرة في الراك لا يمكن أن تتجاوز السعة الكلية',
    );
  }
}

equipmentRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const query = equipmentQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    // Archived items stay hidden from everyone except an admin who
    // explicitly asks for them (data-model.md §1.4).
    if (!query.includeArchived || authReq.user.role !== 'admin') {
      filter.isArchived = false;
    }
    if (query.mohesrCategory != null) filter.mohesrCategory = query.mohesrCategory;
    if (query.status != null) filter.status = query.status;
    if (query.buildingId != null) filter.buildingId = query.buildingId;
    if (query.systemId != null) filter.systemId = query.systemId;
    if (query.vendorId != null) filter.responsibleVendorId = query.vendorId;
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    if (query.licenseExpiredOnly) {
      filter.warrantyOrLicenseExpiry = { $lt: startOfToday };
    } else if (query.expiringSoon) {
      filter.warrantyOrLicenseExpiry = {
        $gte: startOfToday,
        $lte: new Date(startOfToday.getTime() + 30 * 86_400_000),
      };
    }
    const items = await EquipmentItemModel.find(filter).sort({ itemCode: 1 });
    res.json({ items: items.map(toEquipmentDTO) });
  } catch (err) {
    next(err);
  }
});

equipmentRouter.get('/summary', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const { mode } = summaryQuerySchema.parse(req.query);
    res.json({ summary: await loadEquipmentSummary(mode) });
  } catch (err) {
    next(err);
  }
});

equipmentRouter.get(
  '/export-excel',
  requireAuth,
  requirePasswordChanged,
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const [items, dcItems, buildings, vendors, summary] = await Promise.all([
        EquipmentItemModel.find({ isArchived: false }).sort({ itemCode: 1 }),
        DcReadinessItemModel.find(),
        BuildingModel.find(),
        VendorModel.find(),
        loadEquipmentSummary('items'),
      ]);
      const buildingById = new Map(buildings.map((b) => [b._id.toString(), b]));
      const vendorNameById = new Map(vendors.map((v) => [v._id.toString(), v.name]));
      const exportData: MohesrEquipmentExportData = {
        universityProfile: summary.universityProfile,
        dcRows: dcItems.map((item) => ({
          nameEn: item.nameEn,
          nameAr: item.nameAr,
          description: item.description,
          status: item.status,
          vendorName:
            item.responsibleVendorId != null
              ? (vendorNameById.get(item.responsibleVendorId.toString()) ?? '')
              : '',
          expectedDate: item.expectedDate,
          notes: item.notes,
        })),
        equipmentRows: items.map((item) => {
          const building = buildingById.get(item.buildingId.toString());
          return {
            itemCode: item.itemCode,
            buildingLabel:
              building == null ? '' : building.code === 'DC' ? 'Data Center' : building.nameAr,
            description: item.description,
            proposedDeliveryDate: item.proposedDeliveryDate,
            quantity: item.quantity,
            status: item.status,
            vendorName:
              item.responsibleVendorId != null
                ? (vendorNameById.get(item.responsibleVendorId.toString()) ?? '')
                : '',
            currentExpectedDate: item.currentExpectedDate,
            warrantyOrLicenseExpiry: item.warrantyOrLicenseExpiry,
            notes: item.notes,
          };
        }),
        summary,
      };
      const buffer = await buildMohesrEquipmentWorkbookBuffer(exportData);
      // Report exports are auditable events (contract §3 alias rule).
      await recordAuditEntry({
        actor: actorOf(authReq),
        entityType: 'report',
        entityId: 'campus',
        actionAr: 'تصدير جرد الأجهزة والمعدات (MOHESR) إلى Excel',
        tone: 'standard',
        newState: { reportType: 'mohesr-equipment', exportedItems: items.length },
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="mohesr-equipment.xlsx"');
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  },
);

equipmentRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createEquipmentItemSchema.parse(req.body);
      await assertReferencesExist(input);
      assertRackCapacity(input.rackTotalU, input.rackFreeU);
      const building = await BuildingModel.findById(input.buildingId);
      const itemCode =
        input.itemCode ??
        `EQ-${building?.code ?? 'X'}-${String((await EquipmentItemModel.countDocuments({ buildingId: input.buildingId })) + 1).padStart(3, '0')}`;
      const duplicate = await EquipmentItemModel.findOne({ itemCode });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد بند أجهزة مسجل بنفس الكود');
      }
      const created = await runAudited(
        async (session) => {
          const [item] = await EquipmentItemModel.create(
            [
              {
                ...input,
                itemCode,
                seedKey: `manual:${itemCode.toLowerCase()}`,
                responsibleVendorId: input.responsibleVendorId ?? null,
                seededFromSource: false,
              },
            ],
            session ? { session } : undefined,
          );
          return item as EquipmentItemDocument;
        },
        (item) => [
          {
            actor: actorOf(authReq),
            entityType: 'equipment',
            entityId: item._id.toString(),
            entityCode: item.itemCode,
            actionAr: 'إضافة بند أجهزة / ترخيص',
            tone: 'success',
            newState: { description: item.description, status: item.status },
          },
        ],
      );
      res.status(201).json({ item: toEquipmentDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);

equipmentRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateEquipmentItemSchema.parse(req.body);
      const item = await findEquipmentOr404(req.params.id);
      await assertReferencesExist(patch);
      assertRackCapacity(
        patch.rackTotalU ?? item.rackTotalU,
        patch.rackFreeU ?? item.rackFreeU,
      );
      const previousState = {
        status: item.status,
        quantity: item.quantity,
        warrantyOrLicenseExpiry: item.warrantyOrLicenseExpiry,
      };
      const updated = await runAudited(
        async (session) => {
          Object.assign(item, patch);
          item.userModifiedAt = new Date();
          await item.save(session ? { session } : undefined);
          return item;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'equipment',
            entityId: saved._id.toString(),
            entityCode: saved.itemCode,
            actionAr: 'تعديل بند أجهزة / ترخيص',
            tone: 'standard',
            previousState,
            newState: {
              status: saved.status,
              quantity: saved.quantity,
              warrantyOrLicenseExpiry: saved.warrantyOrLicenseExpiry,
            },
          },
        ],
      );
      res.json({ item: toEquipmentDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);

equipmentRouter.patch(
  '/:id/archive',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { isArchived } = archiveToggleSchema.parse(req.body);
      const item = await findEquipmentOr404(req.params.id);
      const updated = await runAudited(
        async (session) => {
          item.isArchived = isArchived;
          item.archivedAt = isArchived ? new Date() : null;
          item.archivedById = isArchived ? new mongoose.Types.ObjectId(authReq.user.id) : null;
          item.userModifiedAt = new Date();
          await item.save(session ? { session } : undefined);
          return item;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'equipment',
            entityId: saved._id.toString(),
            entityCode: saved.itemCode,
            actionAr: isArchived ? 'أرشفة بند أجهزة' : 'إلغاء أرشفة بند أجهزة',
            tone: isArchived ? 'danger' : 'success',
            newState: { isArchived: saved.isArchived },
          },
        ],
      );
      res.json({ item: toEquipmentDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);

const equipmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

equipmentRouter.post(
  '/import-excel',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  equipmentUpload.single('file'),
  async (req: Request, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (req.file == null) {
        throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف Excel (.xlsx) للاستيراد');
      }
      const result = await importEquipmentWorkbook(req.file.buffer);
      await recordAuditEntry({
        actor: actorOf(authReq),
        entityType: 'equipment',
        entityId: 'campus',
        actionAr: 'استيراد جرد الأجهزة والمعدات من ملف Excel',
        tone: result.rowErrors.length > 0 ? 'danger' : 'success',
        newState: {
          createdCount: result.createdCount,
          updatedCount: result.updatedCount,
          skippedUserModifiedCount: result.skippedUserModifiedCount,
          rowErrorsCount: result.rowErrors.length,
        },
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
