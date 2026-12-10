import { Router } from 'express';
import mongoose, { type HydratedDocument } from 'mongoose';
import {
  archiveReadinessItemSchema,
  updateReadinessAssessmentSchema,
  updateReadinessItemSchema,
  type ReadinessAssessment,
  type ReadinessEvidenceDocument,
  type ReadinessItem,
  type ReadinessItemView,
  type ReadinessLiveMetrics,
  type ReadinessOverviewResponse,
  type UpdateReadinessItemRequest,
} from 'shared';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { EngineeringDocumentModel } from '../models/engineering-document.model.js';
import {
  ReadinessAssessmentModel,
  type ReadinessAssessmentDocument,
} from '../models/readiness-assessment.model.js';
import {
  ReadinessItemModel,
  type ReadinessItemDocument,
} from '../models/readiness-item.model.js';
import { UserModel } from '../models/user.model.js';
import { VendorModel } from '../models/vendor.model.js';
import { runAudited } from '../services/audit.service.js';
import {
  computeLiveMetrics,
  computeReadinessScores,
} from '../services/readiness-metrics.service.js';
import { actorOf } from './systems.routes.js';

export const readinessRouter = Router();

function toAssessmentDTO(
  assessment: Pick<
    ReadinessAssessmentDocument,
    '_id' | 'universityInfo' | 'generalNotes' | 'signOff' | 'seededFromSource' | 'userModifiedAt'
  >,
): ReadinessAssessment {
  return {
    id: assessment._id.toString(),
    universityInfo: assessment.universityInfo,
    generalNotes: assessment.generalNotes,
    signOff: assessment.signOff,
    seededFromSource: assessment.seededFromSource,
    userModifiedAt: assessment.userModifiedAt,
  };
}

function toItemView(
  item: ReadinessItemDocument,
  liveMetrics: ReadinessLiveMetrics,
  evidenceDocuments: ReadinessEvidenceDocument[],
): ReadinessItemView {
  const base: ReadinessItem = {
    id: item._id.toString(),
    code: item.code,
    sectionNumber: item.sectionNumber,
    sectionTitleEn: item.sectionTitleEn,
    sectionTitleAr: item.sectionTitleAr,
    subTableIndex: item.subTableIndex,
    subTableCode: item.subTableCode,
    subTableTitle: item.subTableTitle,
    sortOrder: item.sortOrder,
    promptEn: item.promptEn,
    promptAr: item.promptAr,
    referenceBenchmarkEn: item.referenceBenchmarkEn,
    referenceBenchmarkAr: item.referenceBenchmarkAr,
    response: item.response,
    observedValueText: item.observedValueText,
    liveMetricKey: item.liveMetricKey ?? null,
    notes: item.notes,
    evidenceDocumentIds: item.evidenceDocumentIds.map((id) => id.toString()),
    remediationAction:
      item.remediationAction == null
        ? undefined
        : {
            description: item.remediationAction.description,
            ownerType: item.remediationAction.ownerType,
            ownerUserId: item.remediationAction.ownerUserId?.toString(),
            ownerVendorId: item.remediationAction.ownerVendorId?.toString(),
            targetDate: item.remediationAction.targetDate,
            status: item.remediationAction.status,
          },
    isArchived: item.isArchived,
    archivedAt: item.archivedAt,
    archivedById: item.archivedById?.toString(),
    seededFromSource: item.seededFromSource,
    userModifiedAt: item.userModifiedAt,
  };
  return {
    ...base,
    liveValue: item.liveMetricKey != null ? liveMetrics[item.liveMetricKey] : null,
    evidenceDocuments,
  };
}

async function loadEvidenceDocuments(
  items: readonly ReadinessItemDocument[],
): Promise<Map<string, ReadinessEvidenceDocument>> {
  const ids = [...new Set(items.flatMap((item) => item.evidenceDocumentIds.map(String)))];
  if (ids.length === 0) return new Map();
  const documents = await EngineeringDocumentModel.find({ _id: { $in: ids } })
    .select('code titleAr fileBadge currentFileId')
    .lean();
  return new Map(
    documents.map((document) => [
      document._id.toString(),
      {
        id: document._id.toString(),
        code: document.code,
        titleAr: document.titleAr,
        fileBadge: document.fileBadge,
        currentFileId: document.currentFileId,
      },
    ]),
  );
}

function evidenceOf(
  item: ReadinessItemDocument,
  byId: Map<string, ReadinessEvidenceDocument>,
): ReadinessEvidenceDocument[] {
  return item.evidenceDocumentIds
    .map((id) => byId.get(id.toString()))
    .filter((document): document is ReadinessEvidenceDocument => document != null);
}

async function buildOverview(includeArchived: boolean): Promise<ReadinessOverviewResponse> {
  const [assessment, items, liveMetrics] = await Promise.all([
    ReadinessAssessmentModel.findOne().lean(),
    // Lean rows: DTO mapping below only reads fields; hydration of 153
    // items cost ~15ms locally for nothing.
    ReadinessItemModel.find(includeArchived ? {} : { isArchived: false })
      .sort({ sortOrder: 1 })
      .lean() as unknown as Promise<ReadinessItemDocument[]>,
    computeLiveMetrics(),
  ]);
  const evidenceById = await loadEvidenceDocuments(items);
  // Archived items never enter compliance rollups (data-model.md §2.10).
  const scoredItems = items.filter((item) => !item.isArchived);
  const { sectionScores, subTableScores, totals } = computeReadinessScores(scoredItems);
  return {
    assessment: assessment == null ? null : toAssessmentDTO(assessment),
    items: items.map((item) => toItemView(item, liveMetrics, evidenceOf(item, evidenceById))),
    liveMetrics,
    sectionScores,
    subTableScores,
    totals,
  };
}

readinessRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const includeArchived =
      authReq.user.role === 'admin' && req.query.includeArchived === 'true';
    res.json(await buildOverview(includeArchived));
  } catch (err) {
    next(err);
  }
});

readinessRouter.patch(
  '/assessment',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateReadinessAssessmentSchema.parse(req.body);
      const assessment = await ReadinessAssessmentModel.findOne();
      if (assessment == null) throw notFoundError('تقييم الجاهزية غير موجود');
      const previousState = {
        universityInfo: { ...assessment.universityInfo },
        generalNotes: assessment.generalNotes,
        signOff: { ...assessment.signOff },
      };
      const updated = await runAudited(
        async (session) => {
          if (patch.universityInfo != null) {
            Object.assign(assessment.universityInfo, patch.universityInfo);
          }
          if (patch.generalNotes != null) {
            Object.assign(assessment.generalNotes, patch.generalNotes);
          }
          if (patch.signOff != null) Object.assign(assessment.signOff, patch.signOff);
          assessment.userModifiedAt = new Date();
          await assessment.save(session ? { session } : undefined);
          return assessment;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'readiness_assessment',
            entityId: saved._id.toString(),
            actionAr: 'تحديث بيانات تقييم جاهزية التحول الرقمي',
            tone: 'standard',
            previousState,
            newState: {
              universityInfo: { ...saved.universityInfo },
              generalNotes: saved.generalNotes,
              signOff: { ...saved.signOff },
            },
          },
        ],
      );
      res.json({ assessment: toAssessmentDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);

async function findItemOr404(code: string): Promise<HydratedDocument<ReadinessItemDocument>> {
  const item = await ReadinessItemModel.findOne({ code });
  if (item == null) throw notFoundError('بند الجاهزية المطلوب غير موجود');
  return item;
}

function remediationSnapshot(item: ReadinessItemDocument): Record<string, unknown> {
  const action = item.remediationAction;
  return {
    description: action?.description ?? null,
    ownerType: action?.ownerType ?? null,
    ownerUserId: action?.ownerUserId?.toString() ?? null,
    ownerVendorId: action?.ownerVendorId?.toString() ?? null,
    targetDate: action?.targetDate?.toISOString() ?? null,
    status: action?.status ?? null,
  };
}

function itemAuditState(item: ReadinessItemDocument): Record<string, unknown> {
  return {
    response: item.response,
    observedValueText: item.observedValueText,
    notes: item.notes,
    evidenceDocumentIds: item.evidenceDocumentIds.map(String),
    remediationAction: remediationSnapshot(item),
    isArchived: item.isArchived,
  };
}

// Owner rules (data-model.md §2.10): a remediation action is owned by an
// internal User XOR an external Vendor — never both, never an id without a
// declared type, and the referenced owner must exist.
async function resolveRemediationPatch(
  item: ReadinessItemDocument,
  patch: NonNullable<UpdateReadinessItemRequest['remediationAction']>,
): Promise<void> {
  const merged = {
    description: patch.description ?? item.remediationAction?.description,
    ownerType: patch.ownerType ?? item.remediationAction?.ownerType,
    ownerUserId:
      patch.ownerUserId !== undefined
        ? (patch.ownerUserId ?? undefined)
        : item.remediationAction?.ownerUserId?.toString(),
    ownerVendorId:
      patch.ownerVendorId !== undefined
        ? (patch.ownerVendorId ?? undefined)
        : item.remediationAction?.ownerVendorId?.toString(),
    targetDate:
      patch.targetDate !== undefined ? (patch.targetDate ?? undefined) : item.remediationAction?.targetDate,
    status: patch.status ?? item.remediationAction?.status,
  };
  if (merged.ownerType == null) {
    if (merged.ownerUserId != null || merged.ownerVendorId != null) {
      throw new AppError(422, 'VALIDATION_ERROR', 'حدد نوع مسؤول إجراء المعالجة (مستخدم داخلي أو مقاول)');
    }
  } else if (merged.ownerType === 'user') {
    if (merged.ownerUserId == null || !mongoose.isValidObjectId(merged.ownerUserId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'اختر المستخدم الداخلي المسؤول عن إجراء المعالجة');
    }
    const user = await UserModel.findOne({ _id: merged.ownerUserId, isActive: true });
    if (user == null) throw notFoundError('المستخدم المسؤول عن إجراء المعالجة غير موجود');
    merged.ownerVendorId = undefined;
  } else {
    if (merged.ownerVendorId == null || !mongoose.isValidObjectId(merged.ownerVendorId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'اختر المقاول المسؤول عن إجراء المعالجة');
    }
    const vendor = await VendorModel.findById(merged.ownerVendorId);
    if (vendor == null) throw notFoundError('المقاول المسؤول عن إجراء المعالجة غير موجود');
    merged.ownerUserId = undefined;
  }
  item.remediationAction = {
    description: merged.description,
    ownerType: merged.ownerType,
    ownerUserId:
      merged.ownerUserId != null ? new mongoose.Types.ObjectId(merged.ownerUserId) : undefined,
    ownerVendorId:
      merged.ownerVendorId != null ? new mongoose.Types.ObjectId(merged.ownerVendorId) : undefined,
    targetDate: merged.targetDate,
    status: merged.status,
  };
}

readinessRouter.patch(
  '/items/:code',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateReadinessItemSchema.parse(req.body);
      const item = await findItemOr404(req.params.code as string);
      if (patch.evidenceDocumentIds != null) {
        const uniqueIds = [...new Set(patch.evidenceDocumentIds)];
        const found = await EngineeringDocumentModel.countDocuments({ _id: { $in: uniqueIds } });
        if (found !== uniqueIds.length) {
          throw new AppError(422, 'VALIDATION_ERROR', 'أحد مستندات الأدلة المرتبطة غير موجود');
        }
        patch.evidenceDocumentIds = uniqueIds;
      }
      const previousState = itemAuditState(item);
      const updated = await runAudited(
        async (session) => {
          if (patch.response !== undefined) item.response = patch.response;
          if (patch.observedValueText !== undefined) item.observedValueText = patch.observedValueText;
          if (patch.notes !== undefined) item.notes = patch.notes;
          if (patch.evidenceDocumentIds != null) {
            item.evidenceDocumentIds = patch.evidenceDocumentIds.map(
              (id) => new mongoose.Types.ObjectId(id),
            );
          }
          if (patch.remediationAction != null) {
            await resolveRemediationPatch(item, patch.remediationAction);
          }
          item.userModifiedAt = new Date();
          await item.save(session ? { session } : undefined);
          return item;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'readiness_item',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: 'تحديث بند جاهزية التحول الرقمي',
            tone: 'standard',
            previousState,
            newState: itemAuditState(saved),
          },
        ],
      );
      const liveMetrics = await computeLiveMetrics();
      const evidenceById = await loadEvidenceDocuments([updated]);
      res.json({ item: toItemView(updated, liveMetrics, evidenceOf(updated, evidenceById)) });
    } catch (err) {
      next(err);
    }
  },
);

readinessRouter.patch(
  '/items/:code/archive',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { isArchived } = archiveReadinessItemSchema.parse(req.body);
      const item = await findItemOr404(req.params.code as string);
      const previousState = itemAuditState(item);
      const updated = await runAudited(
        async (session) => {
          item.isArchived = isArchived;
          item.archivedAt = isArchived ? new Date() : null;
          item.archivedById = isArchived
            ? new mongoose.Types.ObjectId(authReq.user.id)
            : null;
          item.userModifiedAt = new Date();
          await item.save(session ? { session } : undefined);
          return item;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'readiness_item',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: isArchived ? 'أرشفة بند جاهزية' : 'استعادة بند جاهزية من الأرشيف',
            tone: 'standard',
            previousState,
            newState: itemAuditState(saved),
          },
        ],
      );
      const liveMetrics = await computeLiveMetrics();
      const evidenceById = await loadEvidenceDocuments([updated]);
      res.json({ item: toItemView(updated, liveMetrics, evidenceOf(updated, evidenceById)) });
    } catch (err) {
      next(err);
    }
  },
);
