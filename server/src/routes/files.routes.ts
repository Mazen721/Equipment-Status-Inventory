import { createReadStream } from 'node:fs';
import { Router } from 'express';
import { requireAuth, requirePasswordChanged, type AuthenticatedRequest } from '../middleware/auth.js';
import { forbiddenError, notFoundError } from '../middleware/error-handler.js';
import { resolveStoredFilePath } from '../middleware/upload.js';
import { EngineeringDocumentModel } from '../models/engineering-document.model.js';
import { FloorPlanModel } from '../models/floor-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { InspectionRecordModel } from '../models/inspection-record.model.js';
import { ObstacleModel } from '../models/obstacle.model.js';
import { StoredFileModel, type StoredFileDocument } from '../models/stored-file.model.js';
import { recordAuditEntry } from '../services/audit.service.js';

export const filesRouter = Router();

// Per-entity authorization (research §3): a file linked to an archived
// entity is visible to admins only; unlinked files are internal to all
// active staff. Returns true when the caller may download the file.
async function isCallerAuthorizedForFile(
  storedFile: StoredFileDocument,
  callerRole: string,
): Promise<boolean> {
  if (callerRole === 'admin' || storedFile.linkedEntityType == null || storedFile.linkedEntityId == null) {
    return true;
  }
  switch (storedFile.linkedEntityType) {
    case 'floor_plan': {
      // Every version of a plan stays downloadable while the plan exists —
      // the current fileId alone would orphan v1 after a v2 upload.
      if (storedFile.linkedEntityId != null) {
        return (await FloorPlanModel.exists({ _id: storedFile.linkedEntityId })) != null;
      }
      const plan = await FloorPlanModel.findOne({
        $or: [{ fileId: storedFile.fileId }, { 'versions.fileId': storedFile.fileId }],
      }).lean();
      return plan != null;
    }
    case 'engineering_doc': {
      if (storedFile.linkedEntityId != null) {
        return (await EngineeringDocumentModel.exists({ _id: storedFile.linkedEntityId })) != null;
      }
      const document = await EngineeringDocumentModel.findOne({
        $or: [
          { currentFileId: storedFile.fileId },
          { 'versions.fileId': storedFile.fileId },
        ],
      }).lean();
      return document != null;
    }
    case 'inspection': {
      const record = await InspectionRecordModel.findById(storedFile.linkedEntityId).lean();
      if (record == null) return false;
      const point = await HandoverPointModel.findById(record.handoverPointId)
        .select('isArchived')
        .lean();
      return point != null && !point.isArchived;
    }
    case 'obstacle': {
      const obstacle = await ObstacleModel.findById(storedFile.linkedEntityId).lean();
      if (obstacle == null) return false;
      const point = await HandoverPointModel.findById(obstacle.handoverPointId)
        .select('isArchived')
        .lean();
      return point != null && !point.isArchived;
    }
  }
}

filesRouter.get('/:fileId', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const storedFile = await StoredFileModel.findOne({ fileId: req.params.fileId });
    if (storedFile == null) {
      throw notFoundError('الملف المطلوب غير موجود');
    }
    if (!(await isCallerAuthorizedForFile(storedFile, authReq.user.role))) {
      throw forbiddenError('هذا الملف مرتبط بعنصر مؤرشف ولا يظهر إلا لمدير النظام');
    }
    await recordAuditEntry({
      actor: { id: authReq.user.id, nameAr: authReq.user.fullNameAr, role: authReq.user.role },
      entityType: 'file_download',
      entityId: storedFile.fileId,
      entityCode: storedFile.originalName,
      actionAr: 'تنزيل ملف',
      tone: 'standard',
    });
    res.setHeader('Content-Type', storedFile.mimeType);
    res.setHeader('Cache-Control', 'private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // SVG can carry script: it is only ever delivered as a download, never
    // rendered inline on the API origin (research §3 SVG rule).
    if (storedFile.mimeType === 'image/svg+xml') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(storedFile.originalName)}"`,
      );
    }
    createReadStream(resolveStoredFilePath(storedFile))
      .on('error', () => {
        if (!res.headersSent) next(notFoundError('تعذر قراءة الملف من وحدة التخزين'));
      })
      .pipe(res);
  } catch (err) {
    next(err);
  }
});
