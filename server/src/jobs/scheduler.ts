import { promises as fs } from 'node:fs';
import cron, { type ScheduledTask } from 'node-cron';
import { Schema, model, type Types } from 'mongoose';
import { env } from '../config/env.js';
import { resolveStoredFilePath } from '../middleware/upload.js';
import { EquipmentItemModel } from '../models/equipment-item.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel } from '../models/obstacle.model.js';
import { StoredFileModel } from '../models/stored-file.model.js';
import { AuditEntryModel } from '../models/audit-entry.model.js';
import { UserModel } from '../models/user.model.js';
import { recordAuditEntry } from '../services/audit.service.js';
import { notify, notifyAdmins } from '../services/notification.service.js';
import { computeUploadUsage } from '../services/storage-usage.js';

// Server-side scheduled jobs (contracts/shared-schemas-and-cloud-iac.md
// §3.2): they fire independently of any user opening a page. A MongoDB
// singleton lock (one document per job, stolen only after its lease expires)
// prevents duplicate runs across restarts and overlapping ticks.
interface SchedulerLockDocument {
  _id: string;
  owner: string;
  expiresAt: Date;
}

const schedulerLockSchema = new Schema<SchedulerLockDocument>({
  _id: { type: String, required: true },
  owner: { type: String, required: true },
  expiresAt: { type: Date, required: true },
});

const SchedulerLockModel = model<SchedulerLockDocument>('SchedulerLock', schedulerLockSchema);

const LOCK_LEASE_MS = 10 * 60 * 1000;

async function withJobLock<T>(jobName: string, job: () => Promise<T>): Promise<T | undefined> {
  const owner = `${process.pid}-${Date.now()}`;
  const now = new Date();
  const acquired = await SchedulerLockModel.findOneAndUpdate(
    { _id: jobName, $or: [{ expiresAt: { $lte: now } }, { owner }] },
    { $set: { owner, expiresAt: new Date(now.getTime() + LOCK_LEASE_MS) } },
    { upsert: true, new: true },
  ).lean();
  if (acquired == null || acquired.owner !== owner) return undefined;
  try {
    return await job();
  } finally {
    await SchedulerLockModel.deleteOne({ _id: jobName, owner });
  }
}

const DAY_MS = 86_400_000;

function dateBucket(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function obstacleRecipients(obstacle: {
  reportedById: Types.ObjectId;
  handoverPointId: Types.ObjectId;
}): Promise<string[]> {
  const recipients = new Set<string>([obstacle.reportedById.toString()]);
  const point = await HandoverPointModel.findById(obstacle.handoverPointId)
    .select('assignedInspectorId')
    .lean();
  if (point?.assignedInspectorId) recipients.add(point.assignedInspectorId.toString());
  const admins = await UserModel.find({ role: 'admin', isActive: true }).select('_id').lean();
  for (const admin of admins) recipients.add(admin._id.toString());
  return [...recipients];
}

/** Hourly: 48h deadline warnings + overdue alerts for active obstacles. */
export async function runObstacleDeadlineJob(now = new Date()): Promise<{ warned: number; overdue: number }> {
  const activeObstacles = await ObstacleModel.find({
    status: { $in: ['open', 'in_progress', 'awaiting_retest'] },
  }).lean();
  let warned = 0;
  let overdue = 0;
  for (const obstacle of activeObstacles) {
    const msUntilDeadline = obstacle.targetDeadline.getTime() - now.getTime();
    const recipients = await obstacleRecipients(obstacle);
    if (msUntilDeadline < 0) {
      for (const recipientUserId of recipients) {
        const created = await notify({
          recipientUserId,
          kind: 'obstacle_overdue',
          titleAr: 'معوق تجاوز موعده المستهدف',
          bodyAr: `المعوق ${obstacle.code} (${obstacle.categoryAr}) تجاوز موعد الإغلاق المستهدف.`,
          linkPath: '/obstacles',
          dedupeKey: `obstacle_overdue:${obstacle._id.toString()}:${dateBucket(now)}`,
        });
        if (created) overdue += 1;
      }
    } else if (msUntilDeadline <= 48 * 60 * 60 * 1000) {
      for (const recipientUserId of recipients) {
        const created = await notify({
          recipientUserId,
          kind: 'obstacle_approaching_deadline',
          titleAr: 'معوق يقترب من موعده المستهدف',
          bodyAr: `المعوق ${obstacle.code} (${obstacle.categoryAr}) يقترب موعد إغلاقه المستهدف خلال 48 ساعة.`,
          linkPath: '/obstacles',
          dedupeKey: `obstacle_48h:${obstacle._id.toString()}:${dateBucket(obstacle.targetDeadline)}`,
        });
        if (created) warned += 1;
      }
    }
  }
  return { warned, overdue };
}

/** Daily: 30-day warranty/licence expiry alerts to admins. */
export async function runLicenseExpiryJob(now = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + 30 * DAY_MS);
  const expiringItems = await EquipmentItemModel.find({
    isArchived: false,
    warrantyOrLicenseExpiry: { $gte: now, $lte: horizon },
  }).lean();
  let created = 0;
  for (const item of expiringItems) {
    created += await notifyAdmins({
      kind: 'license_expiring',
      titleAr: 'ترخيص أو ضمان يقترب من الانتهاء',
      bodyAr: `البند ${item.itemCode} (${item.description}) ينتهي ضمانه/ترخيصه خلال 30 يوماً.`,
      linkPath: '/equipment',
      dedupeKeyPrefix: `license_30d:${item._id.toString()}:${dateBucket(item.warrantyOrLicenseExpiry as Date)}`,
    });
  }
  return created;
}

/** Every 6h: delete chunked-upload photos still orphaned after 24 hours. */
export async function runOrphanPhotoSweepJob(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const orphans = await StoredFileModel.find({
    isOrphanCandidate: true,
    createdAt: { $lt: cutoff },
  });
  for (const orphan of orphans) {
    await fs.rm(resolveStoredFilePath(orphan), { force: true });
    await orphan.deleteOne();
  }
  return orphans.length;
}

/** Every 6h: UPLOAD_DIR quota alert once usage reaches the configured pct. */
export async function runUploadQuotaJob(): Promise<{ usagePct: number; alerted: boolean }> {
  const usage = await computeUploadUsage();
  if (usage.usagePct < env.uploadQuotaAlertPct) {
    return { usagePct: usage.usagePct, alerted: false };
  }
  const systemActor = await UserModel.findOne({ role: 'admin', isActive: true })
    .sort({ createdAt: 1 })
    .lean();
  // At most one quota audit alert per day, however often the job ticks.
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const alreadyAlertedToday =
    (await AuditEntryModel.countDocuments({
      entityType: 'system',
      entityId: 'upload-volume',
      createdAt: { $gte: startOfToday },
    })) > 0;
  if (systemActor != null && !alreadyAlertedToday) {
    await recordAuditEntry({
      actor: {
        id: systemActor._id.toString(),
        nameAr: systemActor.fullNameAr,
        role: systemActor.role,
      },
      entityType: 'system',
      entityId: 'upload-volume',
      actionAr: `تنبيه مساحة التخزين: وصل استخدام وحدة التخزين إلى ${usage.usagePct}%`,
      tone: 'danger',
    });
  }
  console.warn(
    `[scheduler] UPLOAD_DIR usage ${usage.usagePct}% >= alert threshold ${env.uploadQuotaAlertPct}%`,
  );
  return { usagePct: usage.usagePct, alerted: true };
}

const scheduledTasks: ScheduledTask[] = [];

function scheduleJob(expression: string, jobName: string, job: () => Promise<unknown>): void {
  scheduledTasks.push(
    cron.schedule(expression, () => {
      void withJobLock(jobName, job).catch((err: unknown) => {
        console.error(`[scheduler] job ${jobName} failed:`, err);
      });
    }),
  );
}

export function startScheduler(): void {
  if (!env.schedulerEnabled || scheduledTasks.length > 0) return;
  scheduleJob('0 * * * *', 'obstacle-deadlines', () => runObstacleDeadlineJob());
  scheduleJob('0 2 * * *', 'license-expiry', () => runLicenseExpiryJob());
  scheduleJob('0 */6 * * *', 'orphan-photo-sweep', () => runOrphanPhotoSweepJob());
  scheduleJob('30 */6 * * *', 'upload-quota', () => runUploadQuotaJob());
  console.log('[scheduler] scheduled jobs started');
}

export function stopScheduler(): void {
  for (const task of scheduledTasks) task.stop();
  scheduledTasks.length = 0;
}
