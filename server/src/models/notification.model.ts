import { Schema, model, type Types } from 'mongoose';

// data-model.md §2.11 — deduplicated in-app notifications. The unique
// (recipientUserId, dedupeKey) index is what stops scheduled sweeps from
// spamming duplicate bells.
export const NOTIFICATION_KINDS = [
  'obstacle_approaching_deadline',
  'obstacle_overdue',
  'awaiting_retest',
  'sync_conflict',
  'conflict_review_required',
  'license_expiring',
  'plan_delayed',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationDocument {
  _id: Types.ObjectId;
  recipientUserId: Types.ObjectId;
  kind: NotificationKind;
  titleAr: string;
  bodyAr: string;
  linkPath: string;
  isRead: boolean;
  dedupeKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<NotificationDocument>(
  {
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
    titleAr: { type: String, required: true },
    bodyAr: { type: String, required: true },
    linkPath: { type: String, required: true },
    isRead: { type: Boolean, default: false },
    dedupeKey: { type: String, required: true },
  },
  { timestamps: true },
);

notificationSchema.index({ recipientUserId: 1, dedupeKey: 1 }, { unique: true });
notificationSchema.index({ recipientUserId: 1, isRead: 1, createdAt: -1 });
// Bell list sorts by createdAt without an isRead filter.
notificationSchema.index({ recipientUserId: 1, createdAt: -1 });

export const NotificationModel = model<NotificationDocument>('Notification', notificationSchema);
