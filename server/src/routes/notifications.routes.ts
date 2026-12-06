import { Router } from 'express';
import {
  requireAuth,
  requirePasswordChanged,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { notFoundError } from '../middleware/error-handler.js';
import { NotificationModel } from '../models/notification.model.js';

export const notificationsRouter = Router();

notificationsRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const notifications = await NotificationModel.find({ recipientUserId: authReq.user.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({
      notifications: notifications.map((notification) => ({
        ...notification,
        id: notification._id.toString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const notification = await NotificationModel.findOne({
      _id: req.params.id,
      recipientUserId: authReq.user.id,
    });
    if (notification == null) {
      throw notFoundError('الإشعار المطلوب غير موجود');
    }
    // Read-state is the recipient's own view preference, not a domain
    // mutation, so it is intentionally outside the Audit Timeline contract.
    if (!notification.isRead) {
      notification.isRead = true;
      await notification.save();
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
