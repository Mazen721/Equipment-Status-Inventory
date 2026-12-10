import { Router } from 'express';
import type { HydratedDocument } from 'mongoose';
import {
  createSystemSchema,
  updateSystemSchema,
  type SystemCategory,
} from 'shared';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { referenceDataCache } from '../middleware/cache.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import {
  SystemCategoryModel,
  type SystemCategoryDocument,
} from '../models/system-category.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';
import { invalidateReferenceNameMaps } from '../services/reference-cache.js';

export const systemsRouter = Router();

export function toSystemDTO(system: SystemCategoryDocument): SystemCategory {
  return {
    id: system._id.toString(),
    code: system.code,
    nameAr: system.nameAr,
    shortToken: system.shortToken,
    domainGroup: system.domainGroup,
    showInProgressMatrix: system.showInProgressMatrix,
    isActive: system.isActive,
  };
}

export function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

async function findSystemOr404(
  id: string | string[],
): Promise<HydratedDocument<SystemCategoryDocument>> {
  const system = await SystemCategoryModel.findById(id);
  if (system == null) throw notFoundError('النظام المطلوب غير موجود');
  return system;
}

systemsRouter.get('/', requireAuth, requirePasswordChanged, referenceDataCache, async (_req, res, next) => {
  try {
    const systems = (await SystemCategoryModel.find()
      .sort({ domainGroup: 1, code: 1 })
      .lean()) as unknown as SystemCategoryDocument[];
    res.json({ systems: systems.map(toSystemDTO) });
  } catch (err) {
    next(err);
  }
});

systemsRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createSystemSchema.parse(req.body);
      const code = input.code.toUpperCase();
      const duplicate = await SystemCategoryModel.findOne({ code });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد نظام مسجل بنفس الرمز في سجل الأنظمة');
      }
      const created = await runAudited(
        async (session) => {
          const [system] = await SystemCategoryModel.create(
            [{ ...input, code, seededFromSource: false }],
            session ? { session } : undefined,
          );
          return system as SystemCategoryDocument;
        },
        (system) => [
          {
            actor: actorOf(authReq),
            entityType: 'system',
            entityId: system._id.toString(),
            entityCode: system.code,
            actionAr: 'إضافة نظام إلى سجل الأنظمة',
            tone: 'success',
            newState: { nameAr: system.nameAr, domainGroup: system.domainGroup },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.status(201).json({ system: toSystemDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);

systemsRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateSystemSchema.parse(req.body);
      const system = await findSystemOr404(req.params.id);
      const previousState = {
        nameAr: system.nameAr,
        domainGroup: system.domainGroup,
        isActive: system.isActive,
      };
      const updated = await runAudited(
        async (session) => {
          Object.assign(system, patch);
          system.userModifiedAt = new Date();
          await system.save(session ? { session } : undefined);
          return system;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'system',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: 'تعديل بيانات نظام',
            tone: 'standard',
            previousState,
            newState: {
              nameAr: saved.nameAr,
              domainGroup: saved.domainGroup,
              isActive: saved.isActive,
            },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.json({ system: toSystemDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);
