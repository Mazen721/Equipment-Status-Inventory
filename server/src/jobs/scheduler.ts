import { promises as fs } from 'node:fs';
import cron, { type ScheduledTask } from 'node-cron';
import { Schema, model, type Types } from 'mongoose';
import { env } from '../config/env.js';
import { resolveStoredFilePath } from '../middleware/upload.js';
import { BuildingModel } from '../models/building.model.js';
import { EquipmentItemModel } from '../models/equipment-item.model.js';
import { HandoverPlanModel } from '../models/handover-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel } from '../models/obstacle.model.js';
import { StoredFileModel } from '../models/stored-file.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { AuditEntryModel } from '../models/audit-entry.model.js';
import { UserModel } from '../models/user.model.js';
import { drainAuditOutbox, recordAuditEntry } from '../services/audit.service.js';
import { notify, notifyAdmins } from '../services/notification.service.js';
import { computePlanDelay } from '../services/plan-delay.js';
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
const LOCK_HEARTBEAT_MS = 60 * 1000;

export interface JobLockOptions {
  /** Lease length; the heartbeat renews it while the job is still running. */
  leaseMs?: number;
  /** 0 disables the heartbeat (useful for lease-expiry tests). */
  heartbeatMs?: number;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err != null &&
    (err as { code?: number }).code === 11000
  );
}

/**
 * Singleton job lock. R2-027: two instances racing on the same first-time
 * upsert can collide on `_id` (E11000); that simply means another instance won
 * the lock, so it is treated as "already held", not as an error. While the job
 * runs a heartbeat renews the lease, so a slow job cannot be overlapped by a
 * second instance that sees a stale `expiresAt`.
 */
export async function withJobLock<T>(
  jobName: string,
  job: () => Promise<T>,
  options: JobLockOptions = {},
): Promise<T | undefined> {
  const leaseMs = options.leaseMs ?? LOCK_LEASE_MS;
  const heartbeatMs = options.heartbeatMs ?? LOCK_HEARTBEAT_MS;
  const owner = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const now = new Date();
  let acquired: { owner: string } | null;
  try {
    acquired = await SchedulerLockModel.findOneAndUpdate(
      { _id: jobName, $or: [{ expiresAt: { $lte: now } }, { owner }] },
      { $set: { owner, expiresAt: new Date(now.getTime() + leaseMs) } },
      { upsert: true, new: true },
    ).lean();
  } catch (err) {
    if (isDuplicateKeyError(err)) return undefined;
    throw err;
  }
  if (acquired == null || acquired.owner !== owner) return undefined;

  let heartbeat: ReturnType<typeof setInterval> | undefined;
  if (heartbeatMs > 0) {
    heartbeat = setInterval(() => {
      void SchedulerLockModel.updateOne(
        { _id: jobName, owner },
        { $set: { expiresAt: new Date(Date.now() + leaseMs) } },
      ).catch((err) => {
        console.error(`[scheduler] lock heartbeat failed for ${jobName}:`, err);
      });
    }, heartbeatMs);
    heartbeat.unref?.();
  }

  try {
    return await job();
  } finally {
    if (heartbeat != null) clearInterval(heartbeat);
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

/** Daily: warranty/licence expiry alerts (already expired + next 30 days). */
export async function runLicenseExpiryJob(now = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + 30 * DAY_MS);
  const expiringItems = await EquipmentItemModel.find({
    isArchived: false,
    // R2-007: no $gte lower bound — a licence that expired yesterday is still
    // an active compliance problem and must keep alerting until renewed.
    warrantyOrLicenseExpiry: { $lte: horizon },
  }).lean();
  let created = 0;
  for (const item of expiringItems) {
    const expiry = item.warrantyOrLicenseExpiry as Date;
    const isExpired = expiry.getTime() < now.getTime();
    // Expired items escalate once per calendar day (not once ever): the
    // dedupe bucket is today's date, while a future expiry keeps its own
    // immutable date bucket so the 30-day reminder fires exactly once.
    const bucket = isExpired ? dateBucket(now) : dateBucket(expiry);
    created += await notifyAdmins({
      kind: 'license_expiring',
      titleAr: isExpired
        ? 'ترخيص أو ضمان صلاحيته منتهية'
        : 'ترخيص أو ضمان يقترب من الانتهاء',
      bodyAr: isExpired
        ? `البند ${item.itemCode} (${item.description}) صلاحية ضمانه/ترخيصه منتهية منذ ${dateBucket(expiry)} — يلزم التجديد.`
        : `البند ${item.itemCode} (${item.description}) ينتهي ضمانه/ترخيصه خلال 30 يوماً.`,
      linkPath: '/equipment',
      dedupeKeyPrefix: isExpired
        ? `license_expired:${item._id.toString()}:${bucket}`
        : `license_30d:${item._id.toString()}:${bucket}`,
    });
  }
  return created;
}

/** Every 6h: delete chunked-upload photos still orphaned after 24 hours. */
export async function runOrphanPhotoSweepJob(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  // R2-008: take a snapshot of candidate ids, then delete each one with an
  // atomic conditional filter. A sync can link the photo between the snapshot
  // and the delete; in that case the filter no longer matches, the DB record
  // survives, and the bytes must survive with it.
  const candidates = await StoredFileModel.find({
    isOrphanCandidate: true,
    createdAt: { $lt: cutoff },
  }).select('_id');
  let deleted = 0;
  for (const candidate of candidates) {
    const orphan = await StoredFileModel.findOneAndDelete({
      _id: candidate._id,
      isOrphanCandidate: true,
      linkedEntityId: null,
      createdAt: { $lt: cutoff },
    });
    if (orphan == null) continue;
    await fs.rm(resolveStoredFilePath(orphan), { force: true });
    deleted += 1;
  }
  return deleted;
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

/** Daily: notify admins + the lead inspector about delayed handover plans. */
export async function runPlanDeadlineJob(now = new Date()): Promise<number> {
  const plans = await HandoverPlanModel.find({ approvalStatus: 'in_progress' }).lean();
  if (plans.length === 0) return 0;
  const [buildings, systems, admins] = await Promise.all([
    BuildingModel.find({ isArchived: false }).select('code').lean(),
    SystemCategoryModel.find().select('code').lean(),
    UserModel.find({ role: 'admin', isActive: true }).select('_id').lean(),
  ]);
  const buildingCodeById = new Map(
    buildings.map((building) => [building._id.toString(), building.code]),
  );
  const systemCodeById = new Map(
    systems.map((system) => [system._id.toString(), system.code]),
  );
  let created = 0;
  for (const plan of plans) {
    const [totalPoints, passedPoints] = await Promise.all([
      HandoverPointModel.countDocuments({
        buildingId: plan.buildingId,
        systemId: plan.systemId,
        isArchived: false,
      }),
      HandoverPointModel.countDocuments({
        buildingId: plan.buildingId,
        systemId: plan.systemId,
        isArchived: false,
        status: 'passed',
      }),
    ]);
    if (
      !computePlanDelay({
        approvalStatus: plan.approvalStatus,
        targetEndDate: plan.targetEndDate,
        totalPoints,
        passedPoints,
        now,
      })
    ) {
      continue;
    }
    const recipients = new Set<string>(
      admins.map((admin) => admin._id.toString()),
    );
    if (plan.leadInspectorId != null) {
      recipients.add(plan.leadInspectorId.toString());
    }
    const label = `${buildingCodeById.get(plan.buildingId.toString()) ?? '؟'}/${systemCodeById.get(plan.systemId.toString()) ?? '؟'}`;
    for (const recipientUserId of recipients) {
      const wasCreated = await notify({
        recipientUserId,
        kind: 'plan_delayed',
        titleAr: 'خطة استلام تجاوزت موعدها المستهدف',
        bodyAr: `تجاوزت خطة الاستلام ${label} موعدها المستهدف (${dateBucket(plan.targetEndDate)}) دون إكمال جميع نقاطها.`,
        linkPath: '/handover',
        dedupeKey: `plan_delayed:${plan._id.toString()}:${dateBucket(now)}`,
      });
      if (wasCreated) created += 1;
    }
  }
  return created;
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
  scheduleJob('0 3 * * *', 'plan-deadlines', () => runPlanDeadlineJob());
  scheduleJob('0 */6 * * *', 'orphan-photo-sweep', () => runOrphanPhotoSweepJob());
  scheduleJob('30 */6 * * *', 'upload-quota', () => runUploadQuotaJob());
  // R2-020: retry any audit-outbox rows left pending by a failed audit write.
  scheduleJob('*/5 * * * *', 'audit-outbox-drain', () => drainAuditOutbox());
  console.log('[scheduler] scheduled jobs started');
}

export function stopScheduler(): void {
  for (const task of scheduledTasks) task.stop();
  scheduledTasks.length = 0;
}
