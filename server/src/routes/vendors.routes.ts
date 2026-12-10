import { Router } from 'express';
import {
  createVendorSchema,
  updateVendorSchema,
  type Vendor,
  type VendorDetail,
  type VendorLinkedCounts,
  type VendorListItem,
  type VendorObstacleLink,
} from 'shared';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { referenceDataCache } from '../middleware/cache.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { EquipmentItemModel } from '../models/equipment-item.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import {
  computeObstacleIsOverdue,
  ObstacleModel,
  type ObstacleDocument,
} from '../models/obstacle.model.js';
import { VendorModel, type VendorDocument } from '../models/vendor.model.js';
import { runAudited } from '../services/audit.service.js';
import { invalidateReferenceNameMaps } from '../services/reference-cache.js';

export const vendorsRouter = Router();

function toVendorDTO(vendor: VendorDocument): Vendor {
  return {
    id: vendor._id.toString(),
    code: vendor.code,
    name: vendor.name,
    assignedSystemCodes: vendor.assignedSystemCodes,
    contactEngineerName: vendor.contactEngineerName,
    phone: vendor.phone,
    email: vendor.email,
    contractReference: vendor.contractReference,
    isActive: vendor.isActive,
  };
}

async function linkedCountsFor(vendorId: string): Promise<VendorLinkedCounts> {
  const [equipmentCount, handoverPointCount, openObstacleCount, closedObstacleCount] =
    await Promise.all([
      EquipmentItemModel.countDocuments({ responsibleVendorId: vendorId, isArchived: false }),
      HandoverPointModel.countDocuments({ responsibleVendorId: vendorId, isArchived: false }),
      ObstacleModel.countDocuments({ responsibleVendorId: vendorId, status: { $ne: 'closed' } }),
      ObstacleModel.countDocuments({ responsibleVendorId: vendorId, status: 'closed' }),
    ]);
  return { equipmentCount, handoverPointCount, openObstacleCount, closedObstacleCount };
}

function toObstacleLink(obstacle: ObstacleDocument): VendorObstacleLink {
  return {
    id: obstacle._id.toString(),
    code: obstacle.code,
    categoryAr: obstacle.categoryAr,
    descriptionAr: obstacle.descriptionAr,
    severity: obstacle.severity,
    status: obstacle.status,
    isOverdue: computeObstacleIsOverdue(obstacle.status, obstacle.targetDeadline),
    targetDeadline: obstacle.targetDeadline.toISOString(),
    buildingId: obstacle.buildingId.toString(),
    systemId: obstacle.systemId.toString(),
  };
}

vendorsRouter.get('/', requireAuth, requirePasswordChanged, referenceDataCache, async (_req, res, next) => {
  try {
    // Constant query count: one grouped aggregation per linked collection,
    // then the counts are joined in memory — never 4 countDocuments per vendor.
    const [vendors, equipmentCounts, pointCounts, obstacleCounts] = await Promise.all([
      VendorModel.find().sort({ name: 1 }).lean() as unknown as Promise<VendorDocument[]>,
      EquipmentItemModel.aggregate<{ _id: unknown; count: number }>([
        { $match: { isArchived: false, responsibleVendorId: { $ne: null } } },
        { $group: { _id: '$responsibleVendorId', count: { $sum: 1 } } },
      ]),
      HandoverPointModel.aggregate<{ _id: unknown; count: number }>([
        { $match: { isArchived: false, responsibleVendorId: { $ne: null } } },
        { $group: { _id: '$responsibleVendorId', count: { $sum: 1 } } },
      ]),
      ObstacleModel.aggregate<{
        _id: unknown;
        openObstacleCount: number;
        closedObstacleCount: number;
      }>([
        { $match: { responsibleVendorId: { $ne: null } } },
        {
          $group: {
            _id: '$responsibleVendorId',
            openObstacleCount: {
              $sum: { $cond: [{ $ne: ['$status', 'closed'] }, 1, 0] },
            },
            closedObstacleCount: {
              $sum: { $cond: [{ $eq: ['$status', 'closed'] }, 1, 0] },
            },
          },
        },
      ]),
    ]);
    const equipmentByVendor = new Map(
      equipmentCounts.map((row) => [String(row._id), row.count]),
    );
    const pointsByVendor = new Map(pointCounts.map((row) => [String(row._id), row.count]));
    const obstaclesByVendor = new Map(
      obstacleCounts.map((row) => [
        String(row._id),
        { openObstacleCount: row.openObstacleCount, closedObstacleCount: row.closedObstacleCount },
      ]),
    );
    const items: VendorListItem[] = vendors.map((vendor) => {
      const vendorId = vendor._id.toString();
      const obstacleCount = obstaclesByVendor.get(vendorId);
      return {
        ...toVendorDTO(vendor),
        equipmentCount: equipmentByVendor.get(vendorId) ?? 0,
        handoverPointCount: pointsByVendor.get(vendorId) ?? 0,
        openObstacleCount: obstacleCount?.openObstacleCount ?? 0,
        closedObstacleCount: obstacleCount?.closedObstacleCount ?? 0,
      };
    });
    res.json({ vendors: items });
  } catch (err) {
    next(err);
  }
});

vendorsRouter.get('/:id', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const vendor = await VendorModel.findById(req.params.id);
    if (vendor == null) throw notFoundError('المقاول المطلوب غير موجود');
    const vendorId = vendor._id.toString();
    const [counts, equipment, points, obstacles] = await Promise.all([
      linkedCountsFor(vendorId),
      EquipmentItemModel.find({ responsibleVendorId: vendorId, isArchived: false })
        .sort({ itemCode: 1 })
        .lean(),
      HandoverPointModel.find({ responsibleVendorId: vendorId, isArchived: false })
        .sort({ code: 1 })
        .lean(),
      ObstacleModel.find({ responsibleVendorId: vendorId }).sort({ reportedAt: -1 }).lean(),
    ]);
    const detail: VendorDetail = {
      ...toVendorDTO(vendor),
      counts,
      equipment: equipment.map((item) => ({
        id: item._id.toString(),
        itemCode: item.itemCode,
        description: item.description,
        quantity: item.quantity,
        status: item.status,
        buildingId: item.buildingId.toString(),
      })),
      handoverPoints: points.map((point) => ({
        id: point._id.toString(),
        code: point.code,
        titleAr: point.titleAr,
        status: point.status,
        buildingId: point.buildingId.toString(),
        systemId: point.systemId.toString(),
      })),
      openObstacles: obstacles.filter((o) => o.status !== 'closed').map(toObstacleLink),
      closedObstacles: obstacles.filter((o) => o.status === 'closed').map(toObstacleLink),
    };
    res.json({ vendor: detail });
  } catch (err) {
    next(err);
  }
});

vendorsRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createVendorSchema.parse(req.body);
      const duplicate = await VendorModel.findOne({ code: input.code });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد مقاول مسجل بنفس الرمز في الدليل');
      }
      const created = await runAudited(
        async (session) => {
          const [vendor] = await VendorModel.create(
            [{ ...input, seededFromSource: false }],
            session ? { session } : undefined,
          );
          return vendor as VendorDocument;
        },
        (vendor) => [
          {
            actor: {
              id: authReq.user.id,
              nameAr: authReq.user.fullNameAr,
              role: authReq.user.role,
            },
            entityType: 'vendor',
            entityId: vendor._id.toString(),
            entityCode: vendor.code,
            actionAr: 'إضافة مقاول إلى الدليل',
            tone: 'success',
            newState: { name: vendor.name, isActive: vendor.isActive },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.status(201).json({ vendor: toVendorDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);

vendorsRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateVendorSchema.parse(req.body);
      const vendor = await VendorModel.findById(req.params.id);
      if (vendor == null) throw notFoundError('المقاول المطلوب غير موجود');
      const previousState = {
        name: vendor.name,
        contactEngineerName: vendor.contactEngineerName,
        phone: vendor.phone,
        email: vendor.email,
        isActive: vendor.isActive,
      };
      const updated = await runAudited(
        async (session) => {
          Object.assign(vendor, patch);
          // Directory edits are user edits: stamping userModifiedAt is what
          // protects the record from future seed overwrites (FR-024).
          vendor.userModifiedAt = new Date();
          await vendor.save(session ? { session } : undefined);
          return vendor;
        },
        (saved) => [
          {
            actor: {
              id: authReq.user.id,
              nameAr: authReq.user.fullNameAr,
              role: authReq.user.role,
            },
            entityType: 'vendor',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: 'تعديل بيانات مقاول في الدليل',
            tone: 'standard',
            previousState,
            newState: {
              name: saved.name,
              contactEngineerName: saved.contactEngineerName,
              phone: saved.phone,
              email: saved.email,
              isActive: saved.isActive,
            },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.json({ vendor: toVendorDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);
