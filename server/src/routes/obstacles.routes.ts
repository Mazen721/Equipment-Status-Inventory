import { Router } from 'express';
import {
  obstacleStatusUpdateSchema,
  resolveConflictSchema,
  retestObstacleSchema,
  type SyncOperation,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { notFoundError } from '../middleware/error-handler.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel, type ObstacleDocument } from '../models/obstacle.model.js';
import type { AuditActor } from '../services/audit.service.js';
import { toObstacleDTO } from '../services/handover-dto.js';
import {
  applySyncOperation,
  resolveObstacleConflict,
  transitionObstacleStatus,
} from '../services/inspection-sync.service.js';

export const obstaclesRouter = Router();

obstaclesRouter.use(requireAuth, requirePasswordChanged);

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

const listQuerySchema = z.object({
  status: z
    .enum(['open', 'conflict_review', 'in_progress', 'awaiting_retest', 'closed'])
    .optional(),
  overdueOnly: z.coerce.boolean().default(false),
  severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  buildingId: z.string().trim().optional(),
  systemId: z.string().trim().optional(),
  vendorId: z.string().trim().optional(),
  handoverPointId: z.string().trim().optional(),
});

obstaclesRouter.get('/', async (req, res, next) => {
  try {
    const query = listQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (query.status != null) filter.status = query.status;
    if (query.severity != null) filter.severity = query.severity;
    if (query.buildingId != null) filter.buildingId = query.buildingId;
    if (query.systemId != null) filter.systemId = query.systemId;
    if (query.vendorId != null) filter.responsibleVendorId = query.vendorId;
    if (query.handoverPointId != null) filter.handoverPointId = query.handoverPointId;
    if (query.overdueOnly) {
      filter.status = { $in: ['open', 'in_progress', 'awaiting_retest'] };
      filter.targetDeadline = { $lt: new Date() };
    }
    const obstacles = (await ObstacleModel.find(filter)
      .sort({ reportedAt: -1 })
      .lean()) as unknown as ObstacleDocument[];
    // One batched lean lookup embeds each obstacle's point code + assignee;
    // the client previously fetched the whole points list for these two
    // fields alone.
    const pointIds = [...new Set(obstacles.map((o) => o.handoverPointId.toString()))];
    const points =
      pointIds.length === 0
        ? []
        : await HandoverPointModel.find({ _id: { $in: pointIds } })
            .select('code assignedInspectorId revision')
            .lean();
    const pointById = new Map(points.map((point) => [point._id.toString(), point]));
    res.json({
      obstacles: obstacles.map((obstacle) => {
        const point = pointById.get(obstacle.handoverPointId.toString());
        return {
          ...toObstacleDTO(obstacle),
          pointCode: point?.code,
          pointAssignedInspectorId: point?.assignedInspectorId?.toString() ?? null,
          pointRevision: point?.revision,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

obstaclesRouter.patch(
  '/:id/status',
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = obstacleStatusUpdateSchema.parse(req.body);
      const obstacle = await transitionObstacleStatus(
        actorOf(authReq),
        String(req.params.id),
        body.status,
      );
      res.json({ obstacle: toObstacleDTO(obstacle) });
    } catch (err) {
      next(err);
    }
  },
);

obstaclesRouter.post(
  '/:id/resolve-conflict',
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const body = resolveConflictSchema.parse(req.body);
      const obstacle = await resolveObstacleConflict(
        actorOf(authReq),
        String(req.params.id),
        body.decision,
        body.notes,
      );
      res.json({ obstacle: toObstacleDTO(obstacle) });
    } catch (err) {
      next(err);
    }
  },
);

// Online re-test — restricted to the obstacle's assigned inspector or an
// admin (403 otherwise). Delegates to the same sync engine used offline, so
// authorization, the photo gate, locking and the multi-obstacle closure rule
// are identical on both paths.
obstaclesRouter.post('/:id/retest', requireRole('admin', 'inspector'), async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = retestObstacleSchema.parse(req.body);
    const obstacle = await ObstacleModel.findById(req.params.id);
    if (obstacle == null) throw notFoundError('المعوق المطلوب غير موجود');
    const op: SyncOperation = {
      operationType: 'obstacle_retest',
      clientOperationId: body.clientOperationId,
      handoverPointId: obstacle.handoverPointId.toString(),
      targetObstacleId: obstacle._id.toString(),
      baseRevision: body.baseRevision,
      result: body.result,
      resolutionNotes: body.resolutionNotes,
      clientPhotoIds: body.clientPhotoIds,
      capturedAt: body.capturedAt ?? new Date(),
    };
    const result = await applySyncOperation(actorOf(authReq), op, false);
    const refreshed = await ObstacleModel.findById(obstacle._id);
    res.json({ result, obstacle: refreshed != null ? toObstacleDTO(refreshed) : null });
  } catch (err) {
    next(err);
  }
});
