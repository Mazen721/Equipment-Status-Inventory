import { Types, type ClientSession, type HydratedDocument } from 'mongoose';
import type { SyncOperation, SyncOperationResult } from 'shared';
import { AppError, forbiddenError, notFoundError } from '../middleware/error-handler.js';
import { HandoverPointModel, type HandoverPointDocument } from '../models/handover-point.model.js';
import {
  InspectionRecordModel,
  type InspectionRecordDocument,
} from '../models/inspection-record.model.js';
import { ObstacleCodeCounterModel } from '../models/obstacle-code-counter.model.js';
import {
  ACTIVE_OBSTACLE_STATUSES,
  ObstacleModel,
  type ObstacleDocument,
} from '../models/obstacle.model.js';
import { StoredFileModel, type StoredFileDocument } from '../models/stored-file.model.js';
import { runAudited, type AuditActor, type AuditEntryInput } from './audit.service.js';
import { findLockingPlan } from './handover-dto.js';
import { withKeyedLock } from './keyed-lock.js';
import { isDuplicateKeyError, isDuplicateKeyOn } from './mongo-errors.js';
import { notify, notifyAdmins } from './notification.service.js';

// The offline sync engine (data-model.md §4, research.md §5). One function
// applies ONE operation — an initial/follow-up inspection or an obstacle
// re-test — whether it arrived through the batch endpoint (capturedOffline)
// or the single online endpoints, so the conflict rules can never drift
// between the two paths. Device `capturedAt` is advisory only; every
// decision below is made from `baseRevision` vs the point's live `revision`
// and the point's current status.

const DEFAULT_OBSTACLE_DEADLINE_DAYS = 7;
const DAY_MS = 86_400_000;

type SyncActor = AuditActor;

function opResult(
  op: SyncOperation,
  outcome: SyncOperationResult['outcome'],
  point: HandoverPointDocument,
  obstacleId?: string,
): SyncOperationResult {
  return {
    clientOperationId: op.clientOperationId,
    outcome,
    pointStatus: point.status,
    pointRevision: point.revision,
    ...(obstacleId != null ? { obstacleId } : {}),
  };
}

/**
 * Loads the photos an operation references and enforces BOTH ownership keys:
 * the uploader must be the acting inspector, and the photo must have been
 * uploaded for the same `clientOperationId`. A cross-user / cross-operation
 * binding is a hard conflict — never an `awaiting_photos` wait, which would
 * silently leak somebody else's evidence into this operation later.
 */
async function resolvePhotos(
  clientPhotoIds: string[],
  op: SyncOperation,
  actor: SyncActor,
): Promise<StoredFileDocument[]> {
  if (clientPhotoIds.length === 0) return [];
  const photos = await StoredFileModel.find({ clientPhotoId: { $in: clientPhotoIds } });
  for (const photo of photos) {
    const sameOwner = photo.uploadedById.toString() === actor.id;
    const sameOperation =
      photo.clientOperationId == null || photo.clientOperationId === op.clientOperationId;
    if (!sameOwner || !sameOperation) {
      throw new AppError(
        409,
        'CONFLICT',
        'إحدى الصور المرفقة لا تخص هذا المستخدم أو هذه العملية — أعد رفع الصورة من الجهاز الذي التقطها',
      );
    }
  }
  return photos;
}

async function bindPhotos(
  photos: StoredFileDocument[],
  linkedEntityType: 'inspection' | 'obstacle',
  linkedEntityId: string,
  session?: ClientSession,
): Promise<void> {
  if (photos.length === 0) return;
  await StoredFileModel.updateMany(
    { _id: { $in: photos.map((photo) => photo._id) } },
    { $set: { linkedEntityType, linkedEntityId, isOrphanCandidate: false } },
    session ? { session } : undefined,
  );
}

async function nextObstacleCode(): Promise<string> {
  const prefix = `OBS-${new Date().getFullYear()}-`;
  // Seed/manual rows may already use numbers this year, so the counter is
  // fast-forwarded to the highest existing sequence with an atomic `$max`
  // before `$inc` hands out the next number. Both operators are atomic, so
  // concurrent callers always receive distinct values.
  const highest = await ObstacleModel.findOne({ code: { $regex: `^${prefix}` } })
    .sort({ code: -1 })
    .select('code')
    .lean();
  const highestSequence =
    highest == null ? 0 : Number.parseInt(highest.code.slice(prefix.length), 10) || 0;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await ObstacleCodeCounterModel.findOneAndUpdate(
        { _id: prefix },
        { $max: { sequence: highestSequence } },
        { upsert: true, new: true },
      );
      const counter = await ObstacleCodeCounterModel.findOneAndUpdate(
        { _id: prefix },
        { $inc: { sequence: 1 } },
        { new: true },
      );
      if (counter != null) {
        return `${prefix}${String(counter.sequence).padStart(4, '0')}`;
      }
    } catch (err) {
      // Two first-time callers can race on the counter upsert; retry once the
      // winning document exists.
      if (!isDuplicateKeyError(err) || attempt === 4) throw err;
    }
  }
  throw new AppError(
    500,
    'INTERNAL_ERROR',
    'تعذر توليد كود معوق جديد — أعد المحاولة',
  );
}

async function countActiveObstacles(pointId: unknown, session?: ClientSession): Promise<number> {
  return ObstacleModel.countDocuments(
    { handoverPointId: pointId, status: { $in: ACTIVE_OBSTACLE_STATUSES } },
    session ? { session } : undefined,
  );
}

/** Re-tests are restricted to the point's assigned inspector or an admin. */
export function assertRetestAuthorized(actor: SyncActor, point: HandoverPointDocument): void {
  const isAssigned = point.assignedInspectorId?.toString() === actor.id;
  if (actor.role !== 'admin' && !isAssigned) {
    throw forbiddenError('إعادة الفحص مسموحة للمهندس المعيّن لهذه النقطة أو لمدير النظام فقط');
  }
}

async function notifyConflictRecipients(
  point: HandoverPointDocument,
  kind: 'sync_conflict' | 'conflict_review_required',
  titleAr: string,
  bodyAr: string,
  dedupeKey: string,
): Promise<void> {
  await notifyAdmins({ kind, titleAr, bodyAr, linkPath: '/obstacles', dedupeKeyPrefix: dedupeKey });
  const assignedInspectorId = point.assignedInspectorId?.toString();
  if (assignedInspectorId != null) {
    await notify({
      recipientUserId: assignedInspectorId,
      kind,
      titleAr,
      bodyAr,
      linkPath: '/obstacles',
      dedupeKey: `${dedupeKey}:${assignedInspectorId}`,
    });
  }
}

interface ObstacleDraft {
  categoryAr: string;
  descriptionAr: string;
  severity: ObstacleDocument['severity'];
  responsibleVendorId: string;
  targetDeadline: Date;
}

function requireObstacleDraft(op: SyncOperation, point: HandoverPointDocument): ObstacleDraft {
  if (op.obstacle == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'بيانات المعوق مطلوبة عند تسجيل نتيجة «معوق»');
  }
  const responsibleVendorId = op.obstacle.responsibleVendorId ?? point.responsibleVendorId?.toString();
  if (responsibleVendorId == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'يجب تحديد المقاول المسؤول عن المعوق');
  }
  return {
    categoryAr: op.obstacle.categoryAr,
    descriptionAr: op.obstacle.descriptionAr,
    severity: op.obstacle.severity,
    responsibleVendorId,
    targetDeadline:
      op.obstacle.targetDeadline ?? new Date(Date.now() + DEFAULT_OBSTACLE_DEADLINE_DAYS * DAY_MS),
  };
}

async function createObstacle(
  point: HandoverPointDocument,
  draft: ObstacleDraft,
  status: ObstacleDocument['status'],
  clientOperationId: string,
  reportedById: string,
  evidenceFileIds: string[],
  session?: ClientSession,
): Promise<ObstacleDocument> {
  const [obstacle] = await ObstacleModel.create(
    [
      {
        code: await nextObstacleCode(),
        clientOperationId,
        handoverPointId: point._id,
        buildingId: point.buildingId,
        floorId: point.floorId,
        spaceId: point.spaceId,
        systemId: point.systemId,
        categoryAr: draft.categoryAr,
        descriptionAr: draft.descriptionAr,
        severity: draft.severity,
        status,
        responsibleVendorId: draft.responsibleVendorId,
        reportedById,
        reportedAt: new Date(),
        targetDeadline: draft.targetDeadline,
        evidenceFileIds,
        resolutionFileIds: [],
      },
    ],
    session ? { session } : undefined,
  );
  return obstacle;
}

function inspectionAuditEntry(
  actor: SyncActor,
  recordId: string,
  point: HandoverPointDocument,
  actionAr: string,
  tone: AuditEntryInput['tone'],
  newState: Record<string, unknown>,
): AuditEntryInput {
  return {
    actor,
    entityType: 'inspection',
    entityId: recordId,
    entityCode: point.code,
    actionAr,
    tone,
    newState,
  };
}

async function applyInspection(
  actor: SyncActor,
  op: SyncOperation,
  point: HydratedDocument<HandoverPointDocument>,
  photos: StoredFileDocument[],
  capturedOffline: boolean,
): Promise<SyncOperationResult> {
  const photoFileIds = photos.map((photo) => photo.fileId);
  const activeObstacles = await countActiveObstacles(point._id);

  // Offline `passed`/`not_testable` NEVER overwrites an active `blocked`
  // point (Clarification 2 / data-model §4 rule 1): the attempt is logged,
  // the point is preserved untouched, and both sides are notified.
  if (point.status === 'blocked' && activeObstacles > 0 && op.result !== 'blocked') {
    const record = await runAudited(
      async (session) => {
        const [created] = await InspectionRecordModel.create(
          [
            {
              clientOperationId: op.clientOperationId,
              handoverPointId: point._id,
              baseRevision: op.baseRevision,
              inspectorId: actor.id,
              inspectionType: 'initial_or_followup',
              result: op.result,
              notes: op.notes ?? '',
              photoFileIds,
              capturedOffline,
              capturedAt: op.capturedAt,
              syncedAt: new Date(),
              syncOutcome: 'conflict_preserved_blocked',
            },
          ],
          session ? { session } : undefined,
        );
        return created;
      },
      (created) => [
        inspectionAuditEntry(actor, created._id.toString(), point, 'حُفظت حالة «معوق» القائمة أمام محاولة فحص متعارضة', 'danger', {
          outcome: 'conflict_preserved_blocked',
          attemptedResult: op.result,
        }),
      ],
    );
    await bindPhotos(photos, 'inspection', record._id.toString());
    await notifyConflictRecipients(
      point,
      'sync_conflict',
      'تعارض مزامنة: حُفظت حالة المعوق',
      `وصلت نتيجة فحص «${op.result === 'passed' ? 'ناجح' : 'غير قابل للفحص'}» للنقطة ${point.code} بينما توجد معوقات نشطة عليها — لم تُستبدل حالة «معوق».`,
      `sync-conflict:${op.clientOperationId}`,
    );
    return opResult(op, 'conflict_preserved_blocked', point);
  }

  // Offline `blocked` against an already-`passed` point must NOT silently
  // regress it ONLY when the captured revision is stale (baseRevision < the
  // live revision). A current-revision submission — online or freshly
  // captured offline — is authoritative and applies normally (data-model §4:
  // conflict detection is decided strictly by `baseRevision` vs `revision`).
  if (
    capturedOffline &&
    op.baseRevision < point.revision &&
    point.status === 'passed' &&
    op.result === 'blocked'
  ) {
    const draft = requireObstacleDraft(op, point);
    const { record, obstacle } = await runAudited(
      async (session) => {
        const createdObstacle = await createObstacle(
          point,
          draft,
          'conflict_review',
          op.clientOperationId,
          actor.id,
          photoFileIds,
          session,
        );
        const [createdRecord] = await InspectionRecordModel.create(
          [
            {
              clientOperationId: op.clientOperationId,
              handoverPointId: point._id,
              targetObstacleId: createdObstacle._id,
              baseRevision: op.baseRevision,
              inspectorId: actor.id,
              inspectionType: 'initial_or_followup',
              result: op.result,
              notes: op.notes ?? '',
              photoFileIds,
              capturedOffline,
              capturedAt: op.capturedAt,
              syncedAt: new Date(),
              syncOutcome: 'conflict_review_created',
            },
          ],
          session ? { session } : undefined,
        );
        return { record: createdRecord, obstacle: createdObstacle };
      },
      ({ record: createdRecord, obstacle: createdObstacle }) => [
        inspectionAuditEntry(actor, createdRecord._id.toString(), point, 'أُنشئت مراجعة تعارض لمعوق جديد على نقطة ناجحة', 'danger', {
          outcome: 'conflict_review_created',
          obstacleId: createdObstacle._id.toString(),
        }),
        {
          actor,
          entityType: 'obstacle',
          entityId: createdObstacle._id.toString(),
          entityCode: createdObstacle.code,
          actionAr: 'أُنشئ معوق بحالة «قيد مراجعة التعارض»',
          tone: 'danger',
          newState: { status: 'conflict_review', handoverPointCode: point.code },
        },
      ],
    );
    await bindPhotos(photos, 'obstacle', obstacle._id.toString());
    await notifyConflictRecipients(
      point,
      'conflict_review_required',
      'معوق جديد يحتاج مراجعة تعارض',
      `سُجّل معوق على النقطة الناجحة ${point.code} — بانتظار تأكيد المراجعة أو إلغائها.`,
      `conflict-review:${obstacle._id.toString()}`,
    );
    return opResult(op, 'conflict_review_created', point, obstacle._id.toString());
  }

  // Normal application: the result becomes the point's new status.
  const draft = op.result === 'blocked' ? requireObstacleDraft(op, point) : null;
  const { record, obstacle } = await runAudited(
    async (session) => {
      const createdObstacle =
        draft != null
          ? await createObstacle(point, draft, 'open', op.clientOperationId, actor.id, photoFileIds, session)
          : null;
      point.status = op.result;
      point.revision += 1;
      point.lastInspectedAt = new Date();
      point.lastInspectedById = new Types.ObjectId(actor.id);
      await point.save(session ? { session } : undefined);
      const [createdRecord] = await InspectionRecordModel.create(
        [
          {
            clientOperationId: op.clientOperationId,
            handoverPointId: point._id,
            targetObstacleId: createdObstacle?._id ?? null,
            baseRevision: op.baseRevision,
            inspectorId: actor.id,
            inspectionType: 'initial_or_followup',
            result: op.result,
            notes: op.notes ?? '',
            photoFileIds,
            capturedOffline,
            capturedAt: op.capturedAt,
            syncedAt: new Date(),
            syncOutcome: 'applied',
          },
        ],
        session ? { session } : undefined,
      );
      return { record: createdRecord, obstacle: createdObstacle };
    },
    ({ record: createdRecord, obstacle: createdObstacle }) => {
      const entries: AuditEntryInput[] = [
        inspectionAuditEntry(
          actor,
          createdRecord._id.toString(),
          point,
          op.result === 'passed'
            ? 'سُجّلت نتيجة فحص «ناجح»'
            : op.result === 'blocked'
              ? 'سُجّلت نتيجة فحص «معوق»'
              : 'سُجّلت نتيجة فحص «غير قابل للفحص»',
          op.result === 'passed' ? 'success' : op.result === 'blocked' ? 'danger' : 'standard',
          { status: point.status, revision: point.revision },
        ),
      ];
      if (createdObstacle != null) {
        entries.push({
          actor,
          entityType: 'obstacle',
          entityId: createdObstacle._id.toString(),
          entityCode: createdObstacle.code,
          actionAr: 'أُنشئ معوق جديد من نتيجة الفحص',
          tone: 'danger',
          newState: { status: 'open', handoverPointCode: point.code },
        });
      }
      return entries;
    },
  );
  if (obstacle != null) {
    await bindPhotos(photos, 'obstacle', obstacle._id.toString());
  } else {
    await bindPhotos(photos, 'inspection', record._id.toString());
  }
  return opResult(op, 'applied', point, obstacle?._id.toString());
}

async function applyRetest(
  actor: SyncActor,
  op: SyncOperation,
  point: HydratedDocument<HandoverPointDocument>,
  photos: StoredFileDocument[],
  capturedOffline: boolean,
): Promise<SyncOperationResult> {
  assertRetestAuthorized(actor, point);
  if (op.result === 'not_testable') {
    throw new AppError(422, 'VALIDATION_ERROR', 'نتيجة إعادة الفحص إما «ناجح» أو «معوق»');
  }
  if (op.targetObstacleId == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'يجب تحديد المعوق المستهدف بإعادة الفحص');
  }
  const obstacle = await ObstacleModel.findById(op.targetObstacleId);
  if (obstacle == null || obstacle.handoverPointId.toString() !== point._id.toString()) {
    throw notFoundError('المعوق المستهدف غير موجود على هذه النقطة');
  }
  if (obstacle.status === 'open') {
    // R2-016: re-tests are forward-only. An obstacle fresh out of its first
    // blocked inspection must be acknowledged (in_progress/awaiting_retest)
    // before it can be re-tested, so the lifecycle can never jump backwards.
    throw new AppError(
      409,
      'CONFLICT',
      'لا يمكن إعادة فحص معوق جديد قبل بدء معالجته — حدّث حالته إلى «قيد المعالجة» أو «بانتظار إعادة الفحص» أولاً',
    );
  }
  if (obstacle.status === 'closed') {
    throw new AppError(409, 'CONFLICT', 'هذا المعوق مغلق بالفعل ولا يقبل إعادة فحص جديدة');
  }
  if (obstacle.status === 'conflict_review') {
    throw new AppError(409, 'CONFLICT', 'المعوق قيد مراجعة التعارض — يجب حسم المراجعة أولاً');
  }
  const resolutionNotes = (op.resolutionNotes ?? op.notes ?? '').trim();
  if (op.result === 'passed' && resolutionNotes.length === 0) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'ملاحظات إعادة الفحص إلزامية عند نجاح إعادة الفحص',
    );
  }
  const photoFileIds = photos.map((photo) => photo.fileId);

  const record = await runAudited(
    async (session) => {
      const [createdRecord] = await InspectionRecordModel.create(
        [
          {
            clientOperationId: op.clientOperationId,
            handoverPointId: point._id,
            targetObstacleId: obstacle._id,
            baseRevision: op.baseRevision,
            inspectorId: actor.id,
            inspectionType: 'obstacle_retest',
            result: op.result,
            notes: resolutionNotes,
            photoFileIds,
            capturedOffline,
            capturedAt: op.capturedAt,
            syncedAt: new Date(),
            syncOutcome: 'applied',
          },
        ],
        session ? { session } : undefined,
      );
      obstacle.retestedById = new Types.ObjectId(actor.id);
      if (resolutionNotes.length > 0) obstacle.resolutionNotes = resolutionNotes;
      if (photoFileIds.length > 0) {
        obstacle.resolutionFileIds = [...obstacle.resolutionFileIds, ...photoFileIds];
      }
      if (op.result === 'passed') {
        obstacle.status = 'closed';
        obstacle.closedAt = new Date();
      } else {
        obstacle.status = 'in_progress';
      }
      await obstacle.save(session ? { session } : undefined);
      // Multi-obstacle closure rule: the point turns `passed` ONLY when its
      // LAST active obstacle closes; otherwise it stays `blocked`.
      if (op.result === 'passed' && (await countActiveObstacles(point._id, session)) === 0) {
        point.status = 'passed';
      }
      point.revision += 1;
      point.lastInspectedAt = new Date();
      point.lastInspectedById = obstacle.retestedById;
      await point.save(session ? { session } : undefined);
      return createdRecord;
    },
    (createdRecord) => [
      inspectionAuditEntry(
        actor,
        createdRecord._id.toString(),
        point,
        op.result === 'passed' ? 'أُعيد فحص المعوق وأُغلق بنجاح' : 'أُعيد فحص المعوق وما زال قائماً',
        op.result === 'passed' ? 'success' : 'danger',
        { obstacleId: obstacle._id.toString(), pointStatus: point.status, revision: point.revision },
      ),
      {
        actor,
        entityType: 'obstacle',
        entityId: obstacle._id.toString(),
        entityCode: obstacle.code,
        actionAr: op.result === 'passed' ? 'أُغلق المعوق بعد إعادة فحص ناجحة' : 'عاد المعوق إلى «قيد الإصلاح» بعد إعادة فحص',
        tone: op.result === 'passed' ? 'success' : 'danger',
        newState: { status: obstacle.status },
      },
    ],
  );
  await bindPhotos(photos, 'obstacle', obstacle._id.toString());
  return opResult(op, 'applied', point, obstacle._id.toString());
}

// Same-instance serialization keyed by `clientOperationId`. Two concurrent
// POSTs that carry the same operation id (a retry racing its original) queue
// here: the second one then sees the first's committed record and returns
// `duplicate_noop` instead of hitting the unique index.
const syncOperationLocks = new Map<string, Promise<void>>();

async function findExistingRecordWithRetry(
  clientOperationId: string,
): Promise<HydratedDocument<InspectionRecordDocument> | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const record = await InspectionRecordModel.findOne({ clientOperationId });
    if (record != null) return record;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return null;
}

/**
 * Applies one inspection / re-test operation with the full gate chain:
 * idempotency → mandatory-photo gate → Final-Handover lock → conflict rules.
 */
export async function applySyncOperation(
  actor: SyncActor,
  op: SyncOperation,
  capturedOffline: boolean,
): Promise<SyncOperationResult> {
  return withKeyedLock(syncOperationLocks, op.clientOperationId, () =>
    applySyncOperationGuarded(actor, op, capturedOffline),
  );
}

async function applySyncOperationGuarded(
  actor: SyncActor,
  op: SyncOperation,
  capturedOffline: boolean,
): Promise<SyncOperationResult> {
  try {
    return await applySyncOperationInner(actor, op, capturedOffline);
  } catch (err) {
    // Cross-process backstop: a concurrent writer already inserted this
    // operation. Re-read and report a clean duplicate instead of a 500.
    if (isDuplicateKeyOn(err, 'clientOperationId')) {
      const existingRecord = await findExistingRecordWithRetry(op.clientOperationId);
      const point = await HandoverPointModel.findById(op.handoverPointId);
      if (existingRecord != null && point != null) {
        const existingObstacle = await ObstacleModel.findOne({
          clientOperationId: op.clientOperationId,
        });
        return opResult(op, 'duplicate_noop', point, existingObstacle?._id.toString());
      }
    }
    throw err;
  }
}

async function applySyncOperationInner(
  actor: SyncActor,
  op: SyncOperation,
  capturedOffline: boolean,
): Promise<SyncOperationResult> {
  const point = await HandoverPointModel.findById(op.handoverPointId);
  if (point == null) throw notFoundError('نقطة الاستلام المطلوبة غير موجودة');
  if (point.isArchived) {
    throw new AppError(422, 'VALIDATION_ERROR', 'نقطة الاستلام مؤرشفة ولا تقبل فحوصات جديدة');
  }

  // (1) Engineered idempotency: a replayed operation re-applies nothing.
  const existingRecord = await InspectionRecordModel.findOne({
    clientOperationId: op.clientOperationId,
  });
  if (existingRecord != null) {
    const existingObstacle = await ObstacleModel.findOne({
      clientOperationId: op.clientOperationId,
    });
    return opResult(op, 'duplicate_noop', point, existingObstacle?._id.toString());
  }

  // (2) Mandatory-photo gate: a `blocked` inspection NEVER commits without
  // its photo evidence, and any referenced photo must already be on the
  // server — otherwise the operation waits (`awaiting_photos`, no writes).
  const photos = await resolvePhotos(op.clientPhotoIds, op, actor);
  const blockedNeedsPhoto = op.operationType === 'inspection' && op.result === 'blocked';
  if (
    photos.length !== op.clientPhotoIds.length ||
    (blockedNeedsPhoto && op.clientPhotoIds.length === 0)
  ) {
    return opResult(op, 'awaiting_photos', point);
  }

  // (3) Final-Handover lock: the attempt is recorded and rejected.
  const lockingPlan = await findLockingPlan(point.buildingId.toString(), point.systemId.toString());
  if (lockingPlan != null) {
    await runAudited(
      async (session) => {
        const [created] = await InspectionRecordModel.create(
          [
            {
              clientOperationId: op.clientOperationId,
              handoverPointId: point._id,
              targetObstacleId: op.targetObstacleId ?? null,
              baseRevision: op.baseRevision,
              inspectorId: actor.id,
              inspectionType: op.operationType === 'obstacle_retest' ? 'obstacle_retest' : 'initial_or_followup',
              result: op.result,
              notes: op.notes ?? '',
              photoFileIds: photos.map((photo) => photo.fileId),
              capturedOffline,
              capturedAt: op.capturedAt,
              syncedAt: new Date(),
              syncOutcome: 'rejected_locked',
            },
          ],
          session ? { session } : undefined,
        );
        return created;
      },
      (created) => [
        inspectionAuditEntry(actor, created._id.toString(), point, 'رُفض فحص على نقطة مقفلة باعتماد نهائي', 'danger', {
          outcome: 'rejected_locked',
        }),
      ],
    );
    return opResult(op, 'rejected_locked', point);
  }

  return op.operationType === 'obstacle_retest'
    ? applyRetest(actor, op, point, photos, capturedOffline)
    : applyInspection(actor, op, point, photos, capturedOffline);
}

/** Confirm/discard resolution for a `conflict_review` obstacle. */
export async function resolveObstacleConflict(
  actor: SyncActor,
  obstacleId: string,
  decision: 'confirm' | 'discard',
  notes: string,
): Promise<ObstacleDocument> {
  const obstacle = await ObstacleModel.findById(obstacleId);
  if (obstacle == null) throw notFoundError('المعوق المطلوب غير موجود');
  if (obstacle.status !== 'conflict_review') {
    throw new AppError(409, 'CONFLICT', 'هذا المعوق ليس قيد مراجعة التعارض');
  }
  const point = await HandoverPointModel.findById(obstacle.handoverPointId);
  if (point == null) throw notFoundError('نقطة الاستلام المرتبطة غير موجودة');
  assertRetestAuthorized(actor, point);
  if ((await findLockingPlan(point.buildingId.toString(), point.systemId.toString())) != null) {
    throw new AppError(409, 'CONFLICT', 'النقطة مقفلة باعتماد نهائي — لا يمكن حسم المراجعة');
  }
  // R2-026: capture the point's pre-confirmation state so the audit timeline
  // records both sides of the confirmed conflict (obstacle + point).
  const pointBefore = { status: point.status, revision: point.revision };
  await runAudited(
    async (session) => {
      obstacle.conflictResolvedById = new Types.ObjectId(actor.id);
      obstacle.conflictResolvedAt = new Date();
      obstacle.conflictResolution = decision === 'confirm' ? 'confirmed' : 'discarded';
      if (decision === 'confirm') {
        obstacle.status = 'open';
        point.status = 'blocked';
        point.revision += 1;
        await point.save(session ? { session } : undefined);
      } else {
        obstacle.status = 'closed';
        obstacle.closedAt = new Date();
      }
      await obstacle.save(session ? { session } : undefined);
    },
    () => {
      const entries: AuditEntryInput[] = [
        {
          actor,
          entityType: 'obstacle',
          entityId: obstacle._id.toString(),
          entityCode: obstacle.code,
          actionAr:
            decision === 'confirm'
              ? 'قُبلت مراجعة التعارض — أصبح المعوق مفتوحاً والنقطة «معوق»'
              : 'رُفضت مراجعة التعارض — أُغلق المعوق وبقيت النقطة «ناجح»',
          tone: decision === 'confirm' ? 'danger' : 'success',
          notes: notes.length > 0 ? notes : undefined,
          newState: { status: obstacle.status, conflictResolution: obstacle.conflictResolution },
        },
      ];
      if (decision === 'confirm') {
        // R2-026: a confirmed conflict flips the point to blocked and bumps its
        // revision, so it needs its own audit entry with before/after state.
        entries.push({
          actor,
          entityType: 'handover_point',
          entityId: point._id.toString(),
          entityCode: point.code,
          actionAr: 'تغيّرت حالة نقطة الاستلام إلى «معوق» بعد قبول مراجعة التعارض',
          tone: 'danger',
          notes: notes.length > 0 ? notes : undefined,
          previousState: { status: pointBefore.status, revision: pointBefore.revision },
          newState: { status: point.status, revision: point.revision },
        });
      }
      return entries;
    },
  );
  return obstacle;
}

/** Forward-only lifecycle transitions: open → in_progress → awaiting_retest. */
export async function transitionObstacleStatus(
  actor: SyncActor,
  obstacleId: string,
  nextStatus: 'in_progress' | 'awaiting_retest',
): Promise<ObstacleDocument> {
  const obstacle = await ObstacleModel.findById(obstacleId);
  if (obstacle == null) throw notFoundError('المعوق المطلوب غير موجود');
  const point = await HandoverPointModel.findById(obstacle.handoverPointId);
  if (point != null && (await findLockingPlan(point.buildingId.toString(), point.systemId.toString())) != null) {
    throw new AppError(409, 'CONFLICT', 'النقطة مقفلة باعتماد نهائي — لا يمكن تحديث معوقاتها');
  }
  const allowed =
    (obstacle.status === 'open' && nextStatus === 'in_progress') ||
    (obstacle.status === 'in_progress' && nextStatus === 'awaiting_retest');
  if (!allowed) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'انتقال حالة غير مسموح — التسلسل: مفتوح ← قيد الإصلاح ← بانتظار إعادة الفحص',
    );
  }
  await runAudited(
    async (session) => {
      obstacle.status = nextStatus;
      await obstacle.save(session ? { session } : undefined);
    },
    () => [
      {
        actor,
        entityType: 'obstacle',
        entityId: obstacle._id.toString(),
        entityCode: obstacle.code,
        actionAr:
          nextStatus === 'in_progress' ? 'بدأ إصلاح المعوق' : 'أصبح المعوق بانتظار إعادة الفحص',
        tone: 'standard',
        newState: { status: nextStatus },
      },
    ],
  );
  if (nextStatus === 'awaiting_retest' && point?.assignedInspectorId != null) {
    await notify({
      recipientUserId: point.assignedInspectorId.toString(),
      kind: 'awaiting_retest',
      titleAr: 'معوق بانتظار إعادة الفحص',
      bodyAr: `المعوق ${obstacle.code} على النقطة ${point.code} أصبح بانتظار إعادة الفحص.`,
      linkPath: '/obstacles',
      dedupeKey: `awaiting-retest:${obstacle._id.toString()}:${obstacle.updatedAt.getTime()}`,
    });
  }
  return obstacle;
}
