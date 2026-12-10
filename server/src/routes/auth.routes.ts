import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { changePasswordSchema, demoLoginRequestSchema, loginRequestSchema, type UserRole } from 'shared';
import { env } from '../config/env.js';
import {
  loginRateLimiter,
  requireAuth,
  signAccessToken,
  toUserDTO,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, unauthorizedError } from '../middleware/error-handler.js';
import { UserModel } from '../models/user.model.js';
import { recordAuditEntry, runAudited } from '../services/audit.service.js';
import { countUnreadNotifications } from '../services/notification.service.js';

export const authRouter = Router();

authRouter.post('/login', loginRateLimiter, async (req, res, next) => {
  try {
    const { identifier, password } = loginRequestSchema.parse(req.body);
    const normalizedIdentifier = identifier.trim().toLowerCase();
    const user = await UserModel.findOne({
      $or: [{ email: normalizedIdentifier }, { username: normalizedIdentifier }],
    });
    // One generic message for unknown account, wrong password, and inactive
    // account so the endpoint never leaks which accounts exist.
    if (user == null || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
      throw unauthorizedError('بيانات الدخول غير صحيحة');
    }
    // Unread count rides the login response (parallel with the audit
    // write) so the client needs no extra /auth/me round trip after login.
    const [, unreadNotifications] = await Promise.all([
      recordAuditEntry({
        actor: { id: user._id.toString(), nameAr: user.fullNameAr, role: user.role },
        entityType: 'auth',
        entityId: user._id.toString(),
        entityCode: user.username,
        actionAr: 'تسجيل الدخول',
        tone: 'standard',
      }),
      countUnreadNotifications(user._id.toString()),
    ]);
    res.json({ token: signAccessToken(user), user: toUserDTO(user), unreadNotifications });
  } catch (err) {
    next(err);
  }
});

// Demo login (showcase only, mirrors the Dorak pattern): signs in the
// seeded demo account for the requested role with NO password. The whole
// endpoint exists only when ENABLE_DEMO_LOGIN=true — otherwise it answers
// 404 exactly like an unknown route, and the client hides the buttons.
// Demo usernames are the ones planted by seedDemoUsers (seed/index.ts).
const DEMO_USERNAME_BY_ROLE: Record<UserRole, string> = {
  admin: 'admin',
  inspector: 'inspector',
  executive: 'executive',
};

authRouter.post('/demo-login', loginRateLimiter, async (req, res, next) => {
  try {
    if (!env.enableDemoLogin) {
      throw new AppError(404, 'NOT_FOUND', 'الدخول التجريبي غير مفعّل على هذا الخادم');
    }
    const { role } = demoLoginRequestSchema.parse(req.body);
    const user = await UserModel.findOne({
      username: DEMO_USERNAME_BY_ROLE[role],
      role,
    });
    if (user == null || !user.isActive) {
      throw new AppError(
        404,
        'NOT_FOUND',
        'حساب الدخول التجريبي لهذا الدور غير متاح — تأكد من تفعيل زرع حسابات الديمو أولاً',
      );
    }
    const [, unreadNotifications] = await Promise.all([
      recordAuditEntry({
        actor: { id: user._id.toString(), nameAr: user.fullNameAr, role: user.role },
        entityType: 'auth',
        entityId: user._id.toString(),
        entityCode: user.username,
        actionAr: 'تسجيل الدخول التجريبي',
        tone: 'standard',
      }),
      countUnreadNotifications(user._id.toString()),
    ]);
    const dto = toUserDTO(user);
    // The session is passwordless by design: it must not be diverted to the
    // forced password-change flow (the token carries the demo claim, and
    // requireAuth applies the same override on every later request).
    dto.mustChangePassword = false;
    res.json({ token: signAccessToken(user, { demoSession: true }), user: dto, unreadNotifications });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const user = await UserModel.findById(authReq.user.id);
    if (user == null || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw unauthorizedError('كلمة المرور الحالية غير صحيحة');
    }
    const newPasswordHash = await bcrypt.hash(newPassword, 10);
    // R2-019: the credential write and its audit entry are one audited unit of
    // work. On standalone instances the outbox fallback (R2-020) keeps the
    // audit intent durable instead of silently dropping it.
    await runAudited(
      async (session) => {
        user.passwordHash = newPasswordHash;
        user.mustChangePassword = false;
        await user.save(session ? { session } : undefined);
      },
      () => [
        {
          actor: { id: user._id.toString(), nameAr: user.fullNameAr, role: user.role },
          entityType: 'auth',
          entityId: user._id.toString(),
          entityCode: user.username,
          actionAr: 'تغيير كلمة المرور',
          tone: 'success',
        },
      ],
    );
    res.json({ user: toUserDTO(user) });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const unreadNotifications = await countUnreadNotifications(authReq.user.id);
    res.json({ user: authReq.user, unreadNotifications });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    await recordAuditEntry({
      actor: { id: authReq.user.id, nameAr: authReq.user.fullNameAr, role: authReq.user.role },
      entityType: 'auth',
      entityId: authReq.user.id,
      entityCode: authReq.user.username,
      actionAr: 'تسجيل الخروج',
      tone: 'standard',
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
