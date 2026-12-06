import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { changePasswordSchema, loginRequestSchema } from 'shared';
import {
  loginRateLimiter,
  requireAuth,
  signAccessToken,
  toUserDTO,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { unauthorizedError } from '../middleware/error-handler.js';
import { UserModel } from '../models/user.model.js';
import { recordAuditEntry } from '../services/audit.service.js';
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
    await recordAuditEntry({
      actor: { id: user._id.toString(), nameAr: user.fullNameAr, role: user.role },
      entityType: 'auth',
      entityId: user._id.toString(),
      entityCode: user.username,
      actionAr: 'تسجيل الدخول',
      tone: 'standard',
    });
    res.json({ token: signAccessToken(user), user: toUserDTO(user) });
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
    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.mustChangePassword = false;
    await user.save();
    await recordAuditEntry({
      actor: { id: user._id.toString(), nameAr: user.fullNameAr, role: user.role },
      entityType: 'auth',
      entityId: user._id.toString(),
      entityCode: user.username,
      actionAr: 'تغيير كلمة المرور',
      tone: 'success',
    });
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
