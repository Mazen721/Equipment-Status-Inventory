import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { createUserSchema, updateUserSchema } from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  toUserDTO,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { referenceDataCache } from '../middleware/cache.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { UserModel, type UserDocument } from '../models/user.model.js';
import { runAudited } from '../services/audit.service.js';
import { invalidateReferenceNameMaps } from '../services/reference-cache.js';

export const usersRouter = Router();

const listUsersQuerySchema = z.object({
  role: z.enum(['admin', 'inspector', 'executive']).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

// The only user fields an audit entry may snapshot — passwordHash must never
// reach the Audit Timeline (FR-004 + DTO contract).
function auditSnapshotOf(user: UserDocument): Record<string, unknown> {
  return {
    fullNameAr: user.fullNameAr,
    titleAr: user.titleAr,
    role: user.role,
    phone: user.phone ?? null,
    isActive: user.isActive,
  };
}

usersRouter.get(
  '/directory',
  requireAuth,
  requirePasswordChanged,
  referenceDataCache,
  async (_req, res, next) => {
    try {
      // Minimal assignment directory (FR-002): id, name, and role only — no
      // emails, phones, or account flags leave this endpoint.
      const users = await UserModel.find({ isActive: true })
        .sort({ fullNameAr: 1 })
        .select('fullNameAr role')
        .lean();
      res.json({
        directory: users.map((user) => ({
          id: user._id.toString(),
          fullNameAr: user.fullNameAr,
          role: user.role,
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.get(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const query = listUsersQuerySchema.parse(req.query);
      const filter: Record<string, unknown> = {};
      if (query.role) filter.role = query.role;
      if (query.isActive !== undefined) filter.isActive = query.isActive;
      const users = await UserModel.find(filter)
        .sort({ createdAt: 1 })
        .select('-passwordHash')
        .lean();
      res.json({ users: users.map(toUserDTO) });
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createUserSchema.parse(req.body);
      const duplicate = await UserModel.findOne({
        $or: [{ email: input.email }, { username: input.username }],
      });
      if (duplicate != null) {
        throw new AppError(
          409,
          'CONFLICT',
          'يوجد حساب مسجل بنفس البريد الجامعي أو اسم المستخدم',
        );
      }
      const passwordHash = await bcrypt.hash(input.password, 10);
      const created = await runAudited(
        async (session) => {
          const [user] = await UserModel.create(
            [
              {
                email: input.email,
                username: input.username,
                passwordHash,
                fullNameAr: input.fullNameAr,
                titleAr: input.titleAr,
                role: input.role,
                phone: input.phone,
                isActive: true,
                // Admin-set passwords are temporary by definition (FR-001).
                mustChangePassword: true,
              },
            ],
            session ? { session } : undefined,
          );
          return user as UserDocument;
        },
        (user) => [
          {
            actor: {
              id: authReq.user.id,
              nameAr: authReq.user.fullNameAr,
              role: authReq.user.role,
            },
            entityType: 'user',
            entityId: user._id.toString(),
            entityCode: user.username,
            actionAr: 'إنشاء حساب مستخدم داخلي',
            tone: 'success',
            newState: auditSnapshotOf(user),
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.status(201).json({ user: toUserDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);

usersRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateUserSchema.parse(req.body);
      const user = await UserModel.findById(req.params.id);
      if (user == null) throw notFoundError('المستخدم المطلوب غير موجود');

      // R2-006: an admin can never lock themselves out, and the platform must
      // always keep at least one active admin. These guards run before any
      // mutation so the audit trail never records an impossible state.
      const isSelf = user._id.toString() === authReq.user.id;
      if (isSelf && patch.isActive === false) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'لا يمكنك إيقاف حسابك الحالي — اطلب من مدير نظام آخر إيقافه',
        );
      }
      const demotesAdmin = patch.role !== undefined && patch.role !== 'admin';
      const deactivatesAdmin = patch.isActive === false;
      const removesActiveAdmin =
        user.role === 'admin' && user.isActive && (demotesAdmin || deactivatesAdmin);
      if (removesActiveAdmin) {
        const otherActiveAdmins = await UserModel.countDocuments({
          role: 'admin',
          isActive: true,
          _id: { $ne: user._id },
        });
        if (otherActiveAdmins === 0) {
          throw new AppError(
            409,
            'CONFLICT',
            'لا يمكن إيقاف أو خفض آخر مدير نظام نشط — عيّن مديراً آخر أولاً',
          );
        }
      }

      const previousState = auditSnapshotOf(user);
      const updated = await runAudited(
        async (session) => {
          if (patch.fullNameAr !== undefined) user.fullNameAr = patch.fullNameAr;
          if (patch.titleAr !== undefined) user.titleAr = patch.titleAr;
          if (patch.role !== undefined) user.role = patch.role;
          if (patch.phone !== undefined) {
            user.phone = patch.phone === null ? undefined : patch.phone;
          }
          if (patch.isActive !== undefined) user.isActive = patch.isActive;
          await user.save(session ? { session } : undefined);
          return user;
        },
        (saved) => [
          {
            actor: {
              id: authReq.user.id,
              nameAr: authReq.user.fullNameAr,
              role: authReq.user.role,
            },
            entityType: 'user',
            entityId: saved._id.toString(),
            entityCode: saved.username,
            actionAr: 'تعديل حساب مستخدم داخلي',
            tone: 'standard',
            previousState,
            newState: auditSnapshotOf(saved),
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.json({ user: toUserDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);
