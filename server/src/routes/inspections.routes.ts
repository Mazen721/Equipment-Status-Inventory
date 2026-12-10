import { Router } from 'express';
import {
  onlineInspectionSchema,
  syncBatchSchema,
  type SyncOperation,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { handlePhotoUpload, persistUploadedFile } from '../middleware/upload.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { StoredFileModel } from '../models/stored-file.model.js';
import type { AuditActor } from '../services/audit.service.js';
import { recordAuditEntry } from '../services/audit.service.js';
import {
  applySyncOperation,
  assertRetestAuthorized,
} from '../services/inspection-sync.service.js';

export const inspectionsRouter = Router();

inspectionsRouter.use(requireAuth, requirePasswordChanged, requireRole('admin', 'inspector'));

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

const PHOTO_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

const photoFormSchema = z.object({
  clientPhotoId: z.string().trim().min(1),
  clientOperationId: z.string().trim().min(1),
});

// Chunked photo upload (T055/T058): photos travel BEFORE or WITH their sync
// batch, keyed by the client's UUIDs. Idempotent on clientPhotoId — a retried
// upload returns the already-registered file. Until an inspection/obstacle
// commits and binds it, the file stays an orphan candidate for the 24h sweep.
inspectionsRouter.post('/photos', handlePhotoUpload, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (req.file == null) {
      throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف الصورة');
    }
    const form = photoFormSchema.parse(req.body);
    const existing = await StoredFileModel.findOne({ clientPhotoId: form.clientPhotoId });
    if (existing != null) {
      const { promises: fs } = await import('node:fs');
      const sameOwner = existing.uploadedById.toString() === authReq.user.id;
      const sameOperation =
        existing.clientOperationId == null || existing.clientOperationId === form.clientOperationId;
      // Idempotency only covers a true retry. Reusing somebody else's
      // clientPhotoId (or a different operation's) is an ownership conflict,
      // never a silent hand-back of their file.
      if (!sameOwner || !sameOperation || existing.category !== 'inspection_photo') {
        await fs.rm(req.file.path, { force: true });
        throw new AppError(
          409,
          'CONFLICT',
          'معرّف الصورة مستخدم بالفعل لعملية أو مستخدم آخر — استخدم معرّف صورة جديداً',
        );
      }
      await fs.rm(req.file.path, { force: true });
      res.json({
        fileId: existing.fileId,
        clientPhotoId: form.clientPhotoId,
        clientOperationId: existing.clientOperationId ?? form.clientOperationId,
      });
      return;
    }
    const stored = await persistUploadedFile({
      tempFilePath: req.file.path,
      originalName: req.file.originalname,
      uploadedById: authReq.user.id,
      category: 'inspection_photo',
      allowedMimeTypes: PHOTO_MIME_TYPES,
      clientPhotoId: form.clientPhotoId,
      clientOperationId: form.clientOperationId,
      isOrphanCandidate: true,
    });
    // R2-021: one audit entry per newly-created file. The idempotent branch
    // above returns the existing file without auditing again.
    await recordAuditEntry({
      actor: actorOf(authReq),
      entityType: 'inspection',
      entityId: stored.fileId,
      entityCode: form.clientPhotoId,
      actionAr: 'رُفعت صورة فحص جديدة',
      tone: 'standard',
      newState: {
        clientPhotoId: form.clientPhotoId,
        clientOperationId: form.clientOperationId,
      },
    });
    res.status(201).json({
      fileId: stored.fileId,
      clientPhotoId: form.clientPhotoId,
      clientOperationId: form.clientOperationId,
    });
  } catch (err) {
    next(err);
  }
});

// Single online inspection — the same engine as the offline batch path, so
// online and offline submissions obey identical conflict rules.
inspectionsRouter.post('/', async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const body = onlineInspectionSchema.parse(req.body);
    const op: SyncOperation = { operationType: 'inspection', ...body };
    const result = await applySyncOperation(actorOf(authReq), op, false);
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

// Batch offline sync (max 50 operations, enforced by the shared schema).
// Re-test authorization is validated for the WHOLE batch before anything is
// applied: an unauthorized re-test fails the request with 403 and no partial
// state — the client keeps its queue and surfaces the error.
inspectionsRouter.post('/sync', async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const actor = actorOf(authReq);
    const batch = syncBatchSchema.parse(req.body);
    const retestPointIds = [
      ...new Set(
        batch.operations
          .filter((op) => op.operationType === 'obstacle_retest')
          .map((op) => op.handoverPointId),
      ),
    ];
    if (retestPointIds.length > 0) {
      const retestPoints = await HandoverPointModel.find({ _id: { $in: retestPointIds } });
      for (const point of retestPoints) assertRetestAuthorized(actor, point);
    }
    const results = [];
    for (const op of batch.operations) {
      results.push(await applySyncOperation(actor, op, true));
    }
    res.json({ results });
  } catch (err) {
    next(err);
  }
});
