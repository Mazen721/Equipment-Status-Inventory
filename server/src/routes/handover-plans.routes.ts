import { Router } from 'express';
import { Types, type HydratedDocument } from 'mongoose';
import {
  approveHandoverPlanSchema,
  createHandoverPlanSchema,
  exceptionNotesSchema,
  updateHandoverPlanSchema,
  type HandoverPlanListItem,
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
import { FloorModel } from '../models/floor.model.js';
import {
  HandoverApprovalSnapshotModel,
  type SnapshotObstacleLogEntry,
  type SnapshotPointRosterEntry,
} from '../models/handover-approval-snapshot.model.js';
import { HandoverPlanModel, type HandoverPlanDocument } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel, computeClosureDurationDays } from '../models/obstacle.model.js';
import { SpaceModel } from '../models/space.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { UserModel } from '../models/user.model.js';
import { VendorModel } from '../models/vendor.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';
import { toHandoverPlanDTO } from '../services/handover-dto.js';
import { computePlanDelay } from '../services/plan-delay.js';

export const handoverPlansRouter = Router();

handoverPlansRouter.use(requireAuth, requirePasswordChanged);

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

const listQuerySchema = z.object({
  buildingId: z.string().trim().optional(),
  systemId: z.string().trim().optional(),
});

async function toListItem(plan: HandoverPlanDocument): Promise<HandoverPlanListItem> {
  const points = await HandoverPointModel.find({
    buildingId: plan.buildingId,
    systemId: plan.systemId,
    isArchived: false,
  })
    .select('status')
    .lean();
  const totalPoints = points.length;
  const passedPoints = points.filter((point) => point.status === 'passed').length;
  const completionPct = totalPoints === 0 ? 0 : Math.round((passedPoints / totalPoints) * 100);
  // R2-014: deliberately use the raw counts, not completionPct. 199/200 rounds
  // to 100 but is still unfinished, so the plan must remain delayed.
  const isDelayed = computePlanDelay({
    approvalStatus: plan.approvalStatus,
    targetEndDate: plan.targetEndDate,
    totalPoints,
    passedPoints,
  });
  return { ...toHandoverPlanDTO(plan), totalPoints, passedPoints, completionPct, isDelayed };
}

async function findPlanOr404(id: string | string[]): Promise<HydratedDocument<HandoverPlanDocument>> {
  const plan = await HandoverPlanModel.findById(id);
  if (plan == null) throw notFoundError('خطة الاستلام المطلوبة غير موجودة');
  return plan;
}

handoverPlansRouter.get('/', async (req, res, next) => {
  try {
    const query = listQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (query.buildingId != null) filter.buildingId = query.buildingId;
    if (query.systemId != null) filter.systemId = query.systemId;
    const plans = (await HandoverPlanModel.find(filter)
      .sort({ createdAt: 1 })
      .lean()) as unknown as HandoverPlanDocument[];
    // One grouped aggregation for every plan's point counts; the previous
    // per-plan query fetched all point statuses once per plan (N+1).
    const grouped = await HandoverPointModel.aggregate<{
      _id: { buildingId: unknown; systemId: unknown; status: string };
      count: number;
    }>([
      { $match: { isArchived: false } },
      {
        $group: {
          _id: { buildingId: '$buildingId', systemId: '$systemId', status: '$status' },
          count: { $sum: 1 },
        },
      },
    ]);
    const countsByScope = new Map<string, { total: number; passed: number }>();
    for (const group of grouped) {
      const key = `${String(group._id.buildingId)}:${String(group._id.systemId)}`;
      const counts = countsByScope.get(key) ?? { total: 0, passed: 0 };
      counts.total += group.count;
      if (group._id.status === 'passed') counts.passed += group.count;
      countsByScope.set(key, counts);
    }
    const items = plans.map((plan) => {
      const counts = countsByScope.get(
        `${plan.buildingId.toString()}:${plan.systemId.toString()}`,
      ) ?? { total: 0, passed: 0 };
      const completionPct =
        counts.total === 0 ? 0 : Math.round((counts.passed / counts.total) * 100);
      const isDelayed = computePlanDelay({
        approvalStatus: plan.approvalStatus,
        targetEndDate: plan.targetEndDate,
        totalPoints: counts.total,
        passedPoints: counts.passed,
      });
      return {
        ...toHandoverPlanDTO(plan),
        totalPoints: counts.total,
        passedPoints: counts.passed,
        completionPct,
        isDelayed,
      };
    });
    res.json({ plans: items });
  } catch (err) {
    next(err);
  }
});

handoverPlansRouter.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = createHandoverPlanSchema.parse(req.body);
    const [building, system] = await Promise.all([
      BuildingModel.findById(body.buildingId),
      SystemCategoryModel.findById(body.systemId),
    ]);
    if (building == null) throw notFoundError('المبنى المطلوب غير موجود');
    if (system == null) throw notFoundError('النظام المطلوب غير موجود');
    const existing = await HandoverPlanModel.findOne({
      buildingId: body.buildingId,
      systemId: body.systemId,
    });
    if (existing != null) {
      throw new AppError(409, 'CONFLICT', 'توجد خطة استلام لهذا المبنى والنظام بالفعل');
    }
    const plan = await runAudited(
      async (session) => {
        const [created] = await HandoverPlanModel.create(
          [
            {
              buildingId: body.buildingId,
              systemId: body.systemId,
              targetStartDate: body.targetStartDate,
              targetEndDate: body.targetEndDate,
              plannedPointCount: body.plannedPointCount,
              leadInspectorId: body.leadInspectorId ?? null,
              approvalStatus: 'in_progress',
            },
          ],
          session ? { session } : undefined,
        );
        return created;
      },
      (created) => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_plan',
          entityId: created._id.toString(),
          actionAr: 'أُنشئت خطة استلام جديدة',
          tone: 'standard',
          newState: { plannedPointCount: created.plannedPointCount },
        },
      ],
    );
    res.status(201).json({ plan: await toListItem(plan) });
  } catch (err) {
    next(err);
  }
});

handoverPlansRouter.patch('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = updateHandoverPlanSchema.parse(req.body);
    const plan = await findPlanOr404(req.params.id);
    if (plan.approvalStatus === 'approved') {
      throw new AppError(
        409,
        'CONFLICT',
        'الخطة معتمدة نهائياً — التعديل الوحيد المسموح هو ملاحظات الاستثناء',
      );
    }
    await runAudited(
      async (session) => {
        if (body.targetStartDate !== undefined) plan.targetStartDate = body.targetStartDate;
        if (body.targetEndDate !== undefined) plan.targetEndDate = body.targetEndDate;
        if (body.plannedPointCount !== undefined) plan.plannedPointCount = body.plannedPointCount;
        if (body.leadInspectorId !== undefined) {
          plan.leadInspectorId =
            body.leadInspectorId == null
              ? null
              : new Types.ObjectId(body.leadInspectorId);
        }
        plan.userModifiedAt = new Date();
        await plan.save(session ? { session } : undefined);
      },
      () => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_plan',
          entityId: plan._id.toString(),
          actionAr: 'حُدّثت خطة الاستلام',
          tone: 'standard',
        },
      ],
    );
    res.json({ plan: await toListItem(plan) });
  } catch (err) {
    next(err);
  }
});

// Final Handover Approval (data-model.md §4 rule 3): permitted when every
// non-archived point is `passed` AND no linked obstacle is still non-closed,
// OR when the admin documents explicit exception notes. Approval atomically
// freezes an immutable HandoverApprovalSnapshot and locks the points.
handoverPlansRouter.post('/:id/approve', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = approveHandoverPlanSchema.parse(req.body ?? {});
    const plan = await findPlanOr404(req.params.id);
    if (plan.approvalStatus === 'approved') {
      throw new AppError(409, 'CONFLICT', 'هذه الخطة معتمدة نهائياً بالفعل');
    }
    const [building, system, points] = await Promise.all([
      BuildingModel.findById(plan.buildingId),
      SystemCategoryModel.findById(plan.systemId),
      HandoverPointModel.find({
        buildingId: plan.buildingId,
        systemId: plan.systemId,
        isArchived: false,
      }).sort({ code: 1 }),
    ]);
    if (building == null || system == null) throw notFoundError('بيانات المبنى أو النظام غير موجودة');
    const pointIds = points.map((point) => point._id);
    const obstacles = await ObstacleModel.find({ handoverPointId: { $in: pointIds } }).sort({
      reportedAt: 1,
    });
    const openObstacles = obstacles.filter((obstacle) => obstacle.status !== 'closed');
    const allPassed = points.length > 0 && points.every((point) => point.status === 'passed');
    const exceptionNotes = body.exceptionNotes?.trim() ?? '';
    if ((!allPassed || openObstacles.length > 0) && exceptionNotes.length === 0) {
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        'لا يمكن الاعتماد النهائي قبل نجاح كل النقاط وإغلاق كل المعوقات — أو توثيق ملاحظات استثناء إدارية',
      );
    }

    const [floors, spaces, users, vendors] = await Promise.all([
      FloorModel.find({ buildingId: plan.buildingId }).lean(),
      SpaceModel.find({ buildingId: plan.buildingId }).select('code floorId').lean(),
      UserModel.find().select('fullNameAr').lean(),
      VendorModel.find().select('name').lean(),
    ]);
    const floorLabelById = new Map(floors.map((floor) => [floor._id.toString(), floor.labelAr]));
    const spaceCodeById = new Map(spaces.map((space) => [space._id.toString(), space.code]));
    const userNameById = new Map(users.map((user) => [user._id.toString(), user.fullNameAr]));
    const vendorNameById = new Map(vendors.map((vendor) => [vendor._id.toString(), vendor.name]));
    const pointCodeById = new Map(points.map((point) => [point._id.toString(), point.code]));

    const approvedAt = new Date();
    const roster: SnapshotPointRosterEntry[] = points.map((point) => ({
      handoverPointId: point._id,
      code: point.code,
      titleAr: point.titleAr,
      floorLabelAr: point.floorId ? floorLabelById.get(point.floorId.toString()) : undefined,
      spaceCode: point.spaceId ? spaceCodeById.get(point.spaceId.toString()) : undefined,
      status: point.status,
      revision: point.revision,
      lastInspectedAt: point.lastInspectedAt ?? undefined,
      lastInspectedByNameAr: point.lastInspectedById
        ? userNameById.get(point.lastInspectedById.toString())
        : undefined,
    }));
    const obstacleLog: SnapshotObstacleLogEntry[] = obstacles.map((obstacle) => ({
      obstacleId: obstacle._id,
      code: obstacle.code,
      handoverPointCode: pointCodeById.get(obstacle.handoverPointId.toString()) ?? '',
      categoryAr: obstacle.categoryAr,
      descriptionAr: obstacle.descriptionAr,
      severity: obstacle.severity,
      status: obstacle.status,
      vendorName: vendorNameById.get(obstacle.responsibleVendorId.toString()) ?? '',
      reportedAt: obstacle.reportedAt,
      closedAt: obstacle.closedAt ?? undefined,
      closureDurationDays: computeClosureDurationDays(obstacle.reportedAt, obstacle.closedAt) ?? undefined,
      resolutionNotes: obstacle.resolutionNotes,
    }));

    const snapshot = await runAudited(
      async (session) => {
        const [createdSnapshot] = await HandoverApprovalSnapshotModel.create(
          [
            {
              handoverPlanId: plan._id,
              buildingId: building._id,
              buildingCode: building.code,
              buildingNameAr: building.nameAr,
              systemId: system._id,
              systemCode: system.code,
              systemNameAr: system.nameAr,
              approvedById: authReq.user.id,
              approvedByNameAr: authReq.user.fullNameAr,
              approvedAt,
              exceptionNotes: exceptionNotes.length > 0 ? exceptionNotes : undefined,
              summaryMetrics: {
                plannedPointCount: plan.plannedPointCount,
                totalPoints: points.length,
                passedPoints: points.filter((point) => point.status === 'passed').length,
                blockedPoints: points.filter((point) => point.status === 'blocked').length,
                notTestablePoints: points.filter((point) => point.status === 'not_testable').length,
                closedObstacles: obstacles.length - openObstacles.length,
                openExceptionObstacles: openObstacles.length,
              },
              pointRosterSnapshot: roster,
              obstacleLogSnapshot: obstacleLog,
            },
          ],
          session ? { session } : undefined,
        );
        plan.approvalStatus = 'approved';
        plan.approvedById = new Types.ObjectId(authReq.user.id);
        plan.approvedAt = approvedAt;
        plan.approvalSnapshotId = createdSnapshot._id;
        if (exceptionNotes.length > 0) plan.exceptionNotes = exceptionNotes;
        await plan.save(session ? { session } : undefined);
        return createdSnapshot;
      },
      (createdSnapshot) => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_approval_snapshot',
          entityId: createdSnapshot._id.toString(),
          actionAr: 'اعتُمد الاستلام النهائي وجُمّدت لقطة الاعتماد',
          tone: 'success',
          notes: exceptionNotes.length > 0 ? exceptionNotes : undefined,
          newState: {
            totalPoints: points.length,
            openExceptionObstacles: openObstacles.length,
          },
        },
        {
          actor: actorOf(authReq),
          entityType: 'handover_plan',
          entityId: plan._id.toString(),
          actionAr: 'اعتُمدت خطة الاستلام نهائياً وقُفلت نقاطها',
          tone: 'success',
        },
      ],
    );
    res.status(201).json({ plan: await toListItem(plan), snapshotId: snapshot._id.toString() });
  } catch (err) {
    next(err);
  }
});

// The ONLY permitted post-approval update: appended admin exception notes on
// the plan AND its frozen snapshot (the snapshot's sole mutable field).
handoverPlansRouter.patch('/:id/exception-notes', requireRole('admin'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = exceptionNotesSchema.parse(req.body);
    const plan = await findPlanOr404(req.params.id);
    const appended = body.exceptionNotes.trim();
    await runAudited(
      async (session) => {
        plan.exceptionNotes =
          plan.exceptionNotes != null && plan.exceptionNotes.length > 0
            ? `${plan.exceptionNotes}\n${appended}`
            : appended;
        await plan.save(session ? { session } : undefined);
        if (plan.approvalSnapshotId != null) {
          const snapshot = await HandoverApprovalSnapshotModel.findById(plan.approvalSnapshotId);
          if (snapshot != null) {
            snapshot.exceptionNotes =
              snapshot.exceptionNotes != null && snapshot.exceptionNotes.length > 0
                ? `${snapshot.exceptionNotes}\n${appended}`
                : appended;
            await snapshot.save(session ? { session } : undefined);
          }
        }
      },
      () => [
        {
          actor: actorOf(authReq),
          entityType: 'handover_plan',
          entityId: plan._id.toString(),
          actionAr: 'أُضيفت ملاحظة استثناء إدارية',
          tone: 'standard',
          notes: appended,
        },
      ],
    );
    res.json({ plan: await toListItem(plan) });
  } catch (err) {
    next(err);
  }
});
