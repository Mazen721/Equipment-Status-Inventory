import { Router } from 'express';
import { updateDcReadinessSchema, type DcReadinessItem } from 'shared';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import {
  DcReadinessItemModel,
  computeDcHasIssue,
  type DcReadinessItemDocument,
} from '../models/dc-readiness-item.model.js';
import { VendorModel } from '../models/vendor.model.js';
import { runAudited } from '../services/audit.service.js';
import { actorOf } from './systems.routes.js';

export const dcReadinessRouter = Router();

// Canonical Section A display order (data-model.md §2.6).
const DC_SYSTEM_ORDER = [
  'internet_connectivity',
  'precision_cooling',
  'fire_suppression',
  'ups',
  'power_generator_ats',
  'raised_floor',
  'dc_access_control',
];

export function toDcReadinessDTO(item: DcReadinessItemDocument): DcReadinessItem {
  return {
    id: item._id.toString(),
    systemKey: item.systemKey,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    description: item.description,
    status: item.status,
    rawSourceStatus: item.rawSourceStatus,
    // Verbatim rule (data-model.md §2.6): recomputed at read time from the
    // stored status + blocker flag, never trusted from a stale stored copy.
    hasIssue: computeDcHasIssue(item.status, item.notesFlagBlocker),
    notesFlagBlocker: item.notesFlagBlocker,
    responsibleVendorId: item.responsibleVendorId?.toString() ?? null,
    expectedDate: item.expectedDate,
    rawExpectedDateNote: item.rawExpectedDateNote,
    notes: item.notes,
    seededFromSource: item.seededFromSource,
    userModifiedAt: item.userModifiedAt,
  };
}

dcReadinessRouter.get('/', requireAuth, requirePasswordChanged, async (_req, res, next) => {
  try {
    const items = await DcReadinessItemModel.find();
    const orderIndex = new Map(DC_SYSTEM_ORDER.map((key, index) => [key, index]));
    items.sort(
      (a, b) => (orderIndex.get(a.systemKey) ?? 99) - (orderIndex.get(b.systemKey) ?? 99),
    );
    const dtos = items.map(toDcReadinessDTO);
    res.json({
      items: dtos,
      issuesCount: dtos.filter((item) => item.hasIssue).length,
    });
  } catch (err) {
    next(err);
  }
});

dcReadinessRouter.patch(
  '/:systemKey',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateDcReadinessSchema.parse(req.body);
      const item = await DcReadinessItemModel.findOne({ systemKey: req.params.systemKey });
      if (item == null) throw notFoundError('بند جاهزية مركز البيانات المطلوب غير موجود');
      if (patch.responsibleVendorId != null) {
        const vendor = await VendorModel.findById(patch.responsibleVendorId);
        if (vendor == null) {
          throw new AppError(422, 'VALIDATION_ERROR', 'المقاول المسؤول غير مسجل في الدليل');
        }
      }
      const previousState = {
        status: item.status,
        notesFlagBlocker: item.notesFlagBlocker,
        hasIssue: computeDcHasIssue(item.status, item.notesFlagBlocker),
      };
      const updated = await runAudited(
        async (session) => {
          Object.assign(item, patch);
          item.userModifiedAt = new Date();
          // The model pre-save hook recomputes the stored hasIssue copy.
          await item.save(session ? { session } : undefined);
          return item;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'dc_readiness',
            entityId: saved._id.toString(),
            entityCode: saved.systemKey,
            actionAr: 'تحديث جاهزية مركز البيانات (القسم أ)',
            tone: 'standard',
            previousState,
            newState: {
              status: saved.status,
              notesFlagBlocker: saved.notesFlagBlocker,
              hasIssue: computeDcHasIssue(saved.status, saved.notesFlagBlocker),
            },
          },
        ],
      );
      res.json({ item: toDcReadinessDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);
