import { NotificationModel, type NotificationKind } from '../models/notification.model.js';
import { UserModel } from '../models/user.model.js';

// Deduplicated notification creation (data-model.md §2.11): the unique
// (recipientUserId, dedupeKey) index plus $setOnInsert upsert means repeated
// scheduler sweeps can never create a second bell for the same alert.
export interface NotifyInput {
  recipientUserId: string;
  kind: NotificationKind;
  titleAr: string;
  bodyAr: string;
  linkPath: string;
  dedupeKey: string;
}

/** Returns true only when a new notification was actually inserted. */
export async function notify(input: NotifyInput): Promise<boolean> {
  const result = await NotificationModel.updateOne(
    { recipientUserId: input.recipientUserId, dedupeKey: input.dedupeKey },
    {
      $setOnInsert: {
        recipientUserId: input.recipientUserId,
        kind: input.kind,
        titleAr: input.titleAr,
        bodyAr: input.bodyAr,
        linkPath: input.linkPath,
        dedupeKey: input.dedupeKey,
        isRead: false,
      },
    },
    { upsert: true },
  );
  return result.upsertedCount > 0;
}

/** Sends the same alert to every active admin (scheduler-driven alerts). */
export async function notifyAdmins(
  input: Omit<NotifyInput, 'recipientUserId' | 'dedupeKey'> & { dedupeKeyPrefix: string },
): Promise<number> {
  const admins = await UserModel.find({ role: 'admin', isActive: true }).select('_id').lean();
  let created = 0;
  for (const admin of admins) {
    const wasCreated = await notify({
      ...input,
      recipientUserId: admin._id.toString(),
      dedupeKey: `${input.dedupeKeyPrefix}:${admin._id.toString()}`,
    });
    if (wasCreated) created += 1;
  }
  return created;
}

export async function countUnreadNotifications(recipientUserId: string): Promise<number> {
  return NotificationModel.countDocuments({ recipientUserId, isRead: false });
}
