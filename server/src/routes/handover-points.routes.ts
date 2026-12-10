import { Router } from 'express';
import { Types, type HydratedDocument } from 'mongoose';
import {
  archiveToggleSchema,
  createHandoverPointSchema,
  updateHandoverPointSchema,
  type HandoverPointDetail,
  type HandoverPointListItem,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import multer from 'multer';
import { AuditEntryModel } from '../models/audit-entry.model.js';
import { BuildingModel } from '../models/building.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel, type HandoverPointDocument } from '../models/handover-point.model.js';
import { InspectionRecordModel } from '../models/inspection-record.model.js';
import {
  ACTIVE_OBSTACLE_STATUSES,
  ObstacleModel,
  type ObstacleDocument,
} from '../models/obstacle.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';
import { importHandoverPointsWorkbook } from '../services/excel-handover-points.service.js';
import {
  findLockingPlan,
  toHandoverPointDTO,
  toInspectionRecordDTO,
  toObstacleDTO,
} from '../services/handover-dto.js';

export const handoverPointsRouter = Router();

handoverPointsRouter.use(requireAuth, requirePasswordChanged);

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

const listQuerySchema = z.object({
  buildingId: z.string().trim().optional(),
  systemId: z.string().trim().optional(),
  floorId: z.string().trim().optional(),
  spaceId: z.string().trim().optional(),
  status: z.enum(['passed', 'blocked', 'not_testable', 'pending']).optional(),
  assignedInspectorId: z.string().trim().optional(),
  vendorId: z.string().trim().optional(),
  mine: z.coerce.boolean().default(false),
  includeArchived: z.coerce.boolean().default(false),
});

async function toListItem(point: HandoverPointDocument): Promise<HandoverPointListItem> {
  const [activeObstacles, lockingPlan] = await Promise.all([
    ObstacleModel.find({
      handoverPointId: point._id,
      status: { $in: ACTIVE_OBSTACLE_STATUSES },
    }).sort({ reportedAt: 1 }),
    findLockingPlan(point.buildingId.toString(), point.systemId.toString()),
  ]);
  return {
    ...toHandoverPointDTO(point),
    isLocked: lockingPlan != null,
    activeObstacles: activeObstacles.map(toObstacleDTO),
  };
}

async function findPointOr404(id: string | string[]): Promise<HydratedDocument<HandoverPointDocument>> {
  const point = await HandoverPointModel.findById(id);
  if (point == null) throw notFoundError('نقطة الاستلام المطلوبة غير موجودة');
  return point;
}

async function assertPointUnlocked(point: HandoverPointDocument): Promise<void> {
  const lockingPlan = await findLockingPlan(
    point.buildingId.toString(),
    point.systemId.toString(),
  );
  if (lockingPlan != null) {
    throw new AppError(
      409,
      'CONFLICT',
      'هذه النقطة مقفلة باعتماد نهائي — لا يُسمح بأي تعديل عليها',
    );
  }
}

handoverPointsRouter.get('/', async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const query = listQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (query.buildingId != null) filter.buildingId = query.buildingId;
    if (query.systemId != null) filter.systemId = query.systemId;
    if (query.floorId != null) filter.floorId = query.floorId;
    if (query.spaceId != null) filter.spaceId = query.spaceId;
    if (query.status != null) filter.status = query.status;
    if (query.vendorId != null) filter.responsibleVendorId = query.vendorId;
    if (query.mine) {
      // Offline cache bootstrap for «فحصي»: only the caller's own points.
      filter.assignedInspectorId = authReq.user.id;
    } else if (query.assignedInspectorId != null) {
      filter.assignedInspectorId = query.assignedInspectorId;
    }
    const includeArchived = query.includeArchived && authReq.user.role === 'admin';
    if (!includeArchived) filter.isArchived = false;
    const points = await HandoverPointModel.find(filter).sort({ code: 1 });
    const pointIds = points.map((point) => point._id);
    const pairKeys = [
      ...new Set(
        points.map((point) => `${point.buildingId.toString()}:${point.systemId.toString()}`),
      ),
    ];
    // Two batched lookups instead of two queries per point: all active
    // obstacles for the page, and the approved plans covering its
    // (building, system) pairs.
    const [activeObstacles, lockingPlans] = await Promise.all([
      pointIds.length === 0
        ? Promise.resolve([] as ObstacleDocument[])
        : ObstacleModel.find({
            handoverPointId: { $in: pointIds },
            status: { $in: ACTIVE_OBSTACLE_STATUSES },
          }).sort({ reportedAt: 1 }),
      pairKeys.length === 0
        ? Promise.resolve([])
        : HandoverPlanModel.find({
            approvalStatus: 'approved',
            $or: pairKeys.map((pair) => {
              const [buildingId, systemId] = pair.split(':');
              return { buildingId, systemId };
            }),
          })
            .select('buildingId systemId')
            .lean(),
    ]);
    const obstaclesByPoint = new Map<string, ObstacleDocument[]>();
    for (const obstacle of activeObstacles) {
      const pointId = obstacle.handoverPointId.toString();
      const list = obstaclesByPoint.get(pointId);
      if (list == null) obstaclesByPoint.set(pointId, [obstacle]);
      else list.push(obstacle);
    }
    const lockedPairs = new Set(
      lockingPlans.map((plan) => `${plan.buildingId.toString()}:${plan.systemId.toString()}`),
    );
    const items: HandoverPointListItem[] = points.map((point) => ({
      ...toHandoverPointDTO(point),
      isLocked: lockedPairs.has(`${point.buildingId.toString()}:${point.systemId.toString()}`),
      activeObstacles: (obstaclesByPoint.get(point._id.toString()) ?? []).map(toObstacleDTO),
    }));
    res.json({ points: items });
  } catch (err) {
    next(err);
  }
});

handoverPointsRouter.get('/:id', async (req, res, next) => {
  try {
    const point = await findPointOr404(req.params.id);
    const [listItem, inspections, timeline] = await Promise.all([
      toListItem(point),
      InspectionRecordModel.find({ handoverPointId: point._id })
        .sort({ syncedAt: -1 })
        .limit(50),
      AuditEntryModel.find({ entityType: 'handover_point', entityId: point._id.toString() })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);
    const detail: HandoverPointDetail = {
      ...listItem,
      inspections: inspections.map(toInspectionRecordDTO),
      auditTimeline: timeline.map((entry) => ({
        ...entry,
        id: entry._id.toString(),
        actorId: entry.actorId.toString(),
      })) as HandoverPointDetail['auditTimeline'],
    };
    res.json({ point: detail });
  } catch (err) {
    next(err);
  }
});

handoverPointsRouter.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = createHandoverPointSchema.parse(req.body);
    const [building, system] = await Promise.all([
      BuildingModel.findById(body.buildingId),
      SystemCategoryModel.findById(body.systemId),
    ]);
    if (building == null) throw notFoundError('المبنى المطلوب غير موجود');
    if (system == null) throw notFoundError('النظام المطلوب غير موجود');
    const existing = await HandoverPointModel.findOne({ code: body.code });
    if (existing != null) {
      throw new AppError(409, 'CONFLICT', 'توجد نقطة استلام بهذا الكود بالفعل');
    }
    const point = await runAudited(
      async (session) => {
        // The approved-plan lock must be enforced inside the same audited
        // transaction as the insert: a plan approved concurrently must never
        // slip a new point into a locked (building, system) scope.
        const lockingPlan = await findLockingPlan(
          body.buildingId,
          body.systemId,
          session ?? undefined,
        );
        if (lockingPlan != null) {
          throw new AppError(
            409,
            'CONFLICT',
            'هذا النطاق مقفل باعتماد نهائي — لا يمكن إضافة نقطة استلام جديدة',
          );
        }
        const [created] = await HandoverPointModel.create(
          [
            {
              code: body.code,
              buildingId: body.buildingId,
              floorId: body.floorId,
              spaceId: body.spaceId,
              systemId: body.systemId,
              equipmentItemId: body.equipmentItemId,
              titleAr: body.titleAr,
              descriptionAr: body.descriptionAr,
              assignedInspectorId: body.assignedInspectorId ?? null,
              responsibleVendorId: body.responsibleVendorId ?? null,
              status: 'pending',
              revision: 1,
              mapMarker: body.mapMarker,
            },
          ],
          session ? { session } : undefined,
        );
        return created;
      },
      (created) => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_point',
          entityId: created._id.toString(),
          entityCode: created.code,
          actionAr: 'أُنشئت نقطة استلام جديدة',
          tone: 'standard',
        },
      ],
    );
    res.status(201).json({ point: await toListItem(point) });
  } catch (err) {
    next(err);
  }
});

handoverPointsRouter.patch('/:id', async (req: import('express').Request, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = updateHandoverPointSchema.parse(req.body);
    const point = await findPointOr404(req.params.id);
    await assertPointUnlocked(point);
    // Assignment is an admin decision; inspectors may only nudge map markers.
    const touchesAssignment =
      body.assignedInspectorId !== undefined || body.responsibleVendorId !== undefined;
    const touchesContent = body.titleAr !== undefined || body.descriptionAr !== undefined;
    if ((touchesAssignment || touchesContent) && authReq.user.role !== 'admin') {
      throw new AppError(403, 'FORBIDDEN', 'تعديل بيانات النقطة وتعيين المهندس لمدير النظام فقط');
    }
    await runAudited(
      async (session) => {
        if (body.titleAr !== undefined) point.titleAr = body.titleAr;
        if (body.descriptionAr !== undefined) point.descriptionAr = body.descriptionAr;
        if (body.assignedInspectorId !== undefined) {
          point.assignedInspectorId =
            body.assignedInspectorId == null ? null : new Types.ObjectId(body.assignedInspectorId);
        }
        if (body.responsibleVendorId !== undefined) {
          point.responsibleVendorId =
            body.responsibleVendorId == null ? null : new Types.ObjectId(body.responsibleVendorId);
        }
        if (body.mapMarker !== undefined) {
          point.mapMarker =
            body.mapMarker == null
              ? undefined
              : {
                  floorPlanId:
                    body.mapMarker.floorPlanId != null
                      ? new Types.ObjectId(body.mapMarker.floorPlanId)
                      : undefined,
                  pageNumber: body.mapMarker.pageNumber,
                  xPercent: body.mapMarker.xPercent,
                  yPercent: body.mapMarker.yPercent,
                };
        }
        point.userModifiedAt = new Date();
        await point.save(session ? { session } : undefined);
      },
      () => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_point',
          entityId: point._id.toString(),
          entityCode: point.code,
          actionAr: 'حُدّثت نقطة الاستلام',
          tone: 'standard',
        },
      ],
    );
    res.json({ point: await toListItem(point) });
  } catch (err) {
    next(err);
  }
});

handoverPointsRouter.patch('/:id/archive', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = archiveToggleSchema.parse(req.body);
    const point = await findPointOr404(req.params.id);
    await assertPointUnlocked(point);
    await runAudited(
      async (session) => {
        point.isArchived = body.isArchived;
        point.archivedAt = body.isArchived ? new Date() : null;
        point.archivedById = body.isArchived ? new Types.ObjectId(authReq.user.id) : null;
        await point.save(session ? { session } : undefined);
      },
      () => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_point',
          entityId: point._id.toString(),
          entityCode: point.code,
          actionAr: body.isArchived ? 'أُرشفت نقطة الاستلام' : 'أُلغي أرشفة نقطة الاستلام',
          tone: 'standard',
        },
      ],
    );
    res.json({ point: await toListItem(point) });
  } catch (err) {
    next(err);
  }
});

const pointsImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

handoverPointsRouter.post(
  '/import-excel',
  requireRole('admin'),
  pointsImportUpload.single('file'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (req.file == null) {
        throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف Excel (.xlsx) للاستيراد');
      }
      const buffer = req.file.buffer;
      const result = await runAudited(
        async (session) => importHandoverPointsWorkbook(buffer, session),
        (imported) => [
          {
            actor: actorOf(authReq),
            entityType: 'handover_point',
            entityId: 'import',
            actionAr: `استُوردت ${imported.createdCount} نقطة استلام من ملف Excel`,
            tone: 'standard',
            newState: {
              createdCount: imported.createdCount,
              rowErrorCount: imported.rowErrors.length,
            },
          },
        ],
      );
      res.json({ result });
    } catch (err) {
      next(err);
    }
  },
);
