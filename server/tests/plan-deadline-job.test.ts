import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// R2-023: the daily plan-deadline scheduler must notify admins + the lead
// inspector once per day for an unfinished, past-due plan, using the shared
// date-boundary-aware computePlanDelay rule.

let mongoServer: MongoMemoryServer;
let planId: string;
let pendingPointId: string;

const NOW = new Date('2026-01-15T09:00:00+02:00');

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-plan-deadline-job-test'));

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { HandoverPlanModel } = await import('../src/models/handover-plan.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');

  const passwordHash = await bcrypt.hash('PlanJob@123', 10);
  const [admin, leadInspector] = await UserModel.create([
    {
      username: 'planjob-admin',
      email: 'planjob-admin@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مدير اختبار',
      titleAr: 'مدير',
      role: 'admin',
      isActive: true,
    },
    {
      username: 'planjob-lead',
      email: 'planjob-lead@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مهندس اختبار',
      titleAr: 'مهندس',
      role: 'inspector',
      isActive: true,
    },
  ]);

  const building = await BuildingModel.create({
    code: 'PJ',
    nameAr: 'مبنى اختبار',
    nameEn: 'Plan Job',
    facultyAr: 'اختبار',
    isArchived: false,
    isOutdoorZone: false,
    sortOrder: 99,
  });
  const system = await SystemCategoryModel.create({
    code: 'PJ-SYS',
    nameAr: 'نظام اختبار',
    shortToken: 'PJS',
    domainGroup: 'low_current',
    isActive: true,
  });
  const plan = await HandoverPlanModel.create({
    buildingId: building._id,
    systemId: system._id,
    targetStartDate: new Date('2026-01-01T10:00:00+02:00'),
    targetEndDate: new Date('2026-01-10T10:00:00+02:00'),
    plannedPointCount: 2,
    leadInspectorId: leadInspector._id,
    approvalStatus: 'in_progress',
  });
  planId = plan._id.toString();

  const [passedPoint, pendingPoint] = await HandoverPointModel.create([
    {
      code: 'PJ-PT-001',
      buildingId: building._id,
      systemId: system._id,
      titleAr: 'نقطة مكتملة',
      status: 'passed',
      revision: 2,
    },
    {
      code: 'PJ-PT-002',
      buildingId: building._id,
      systemId: system._id,
      titleAr: 'نقطة متأخرة',
      status: 'pending',
      revision: 1,
    },
  ]);
  void passedPoint;
  pendingPointId = pendingPoint._id.toString();
  void admin;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('runPlanDeadlineJob (R2-023)', () => {
  it('notifies admins + lead inspector once per day for an unfinished past-due plan', async () => {
    const { runPlanDeadlineJob } = await import('../src/jobs/scheduler.js');
    const { NotificationModel } = await import('../src/models/notification.model.js');
    await NotificationModel.deleteMany({ kind: 'plan_delayed' });

    const first = await runPlanDeadlineJob(NOW);
    expect(first).toBe(2);

    const notifications = await NotificationModel.find({
      kind: 'plan_delayed',
      dedupeKey: `plan_delayed:${planId}:2026-01-15`,
    }).lean();
    expect(notifications).toHaveLength(2);
    expect(notifications.every((notification) => notification.isRead === false)).toBe(true);

    // Same calendar day: the daily dedupe key suppresses duplicates.
    expect(await runPlanDeadlineJob(NOW)).toBe(0);

    // Once every point is passed, the plan is no longer delayed.
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    await HandoverPointModel.updateOne({ _id: pendingPointId }, { $set: { status: 'passed' } });
    expect(await runPlanDeadlineJob(NOW)).toBe(0);
  });
});
