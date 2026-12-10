import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Phase 7 behavior suite (T055–T058): the offline sync engine's outcome
// matrix, the mandatory-photo gate, two-way revision conflicts, re-test
// authorization, the multi-obstacle closure rule, and the Final-Handover
// snapshot lock — all exercised through the real HTTP API against a real
// (in-memory) MongoDB, with no mocked internals.

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let otherInspectorToken: string;
let executiveToken: string;
let adminId: string;
let inspectorId: string;
let lockedPointId: string;
let buildingId: string;
let systemId: string;
let building2Id: string;
let system2Id: string;
let vendorId: string;

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Handover@123' })
    .expect(200);
  return response.body.token as string;
}

async function createPoint(
  code: string,
  assignedInspector: string | null = inspectorId,
  scope: { buildingId?: string; systemId?: string } = {},
): Promise<string> {
  const response = await request(app)
    .post('/api/handover-points')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      code,
      buildingId: scope.buildingId ?? buildingId,
      systemId: scope.systemId ?? systemId,
      titleAr: `نقطة ${code}`,
      descriptionAr: 'نقطة فحص للاختبار',
      assignedInspectorId: assignedInspector,
      responsibleVendorId: vendorId,
    })
    .expect(201);
  return response.body.point.id as string;
}

async function createPlan(): Promise<string> {
  const response = await request(app)
    .post('/api/handover-plans')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      buildingId,
      systemId,
      targetStartDate: '2026-09-01',
      targetEndDate: '2026-12-31',
      plannedPointCount: 10,
      leadInspectorId: inspectorId,
    })
    .expect(201);
  return response.body.plan.id as string;
}

function uploadPhoto(token: string, clientPhotoId: string, clientOperationId: string) {
  return request(app)
    .post('/api/inspections/photos')
    .set('Authorization', `Bearer ${token}`)
    .field('clientPhotoId', clientPhotoId)
    .field('clientOperationId', clientOperationId)
    .attach('file', PNG_BYTES, 'evidence.png');
}

interface SyncOp {
  operationType: 'inspection' | 'obstacle_retest';
  clientOperationId: string;
  handoverPointId: string;
  baseRevision: number;
  result: 'passed' | 'blocked' | 'not_testable';
  targetObstacleId?: string;
  resolutionNotes?: string;
  clientPhotoIds: string[];
  capturedAt: string;
  obstacle?: {
    categoryAr: string;
    descriptionAr: string;
    severity: 'high';
    responsibleVendorId: string;
    targetDeadline: string;
  };
}

function inspectionOp(pointId: string, result: SyncOp['result'], overrides: Partial<SyncOp> = {}): SyncOp {
  return {
    operationType: 'inspection',
    clientOperationId: randomUUID(),
    handoverPointId: pointId,
    baseRevision: 1,
    result,
    clientPhotoIds: [],
    capturedAt: new Date().toISOString(),
    ...overrides,
  };
}

function blockedOp(pointId: string, overrides: Partial<SyncOp> = {}): SyncOp {
  return inspectionOp(pointId, 'blocked', {
    obstacle: {
      categoryAr: 'نقص كابلات',
      descriptionAr: 'الكابل الرئيسي غير موصّل',
      severity: 'high',
      responsibleVendorId: vendorId,
      targetDeadline: '2026-12-20',
    },
    ...overrides,
  });
}

/** A blocked op whose mandatory photo is uploaded first (the happy path). */
async function blockedOpWithPhoto(pointId: string, token: string): Promise<SyncOp> {
  const op = blockedOp(pointId);
  const clientPhotoId = randomUUID();
  await uploadPhoto(token, clientPhotoId, op.clientOperationId).expect(201);
  return { ...op, clientPhotoIds: [clientPhotoId] };
}

function sync(token: string, operations: SyncOp[]) {
  return request(app)
    .post('/api/inspections/sync')
    .set('Authorization', `Bearer ${token}`)
    .send({ operations });
}

async function markObstacleStatus(
  obstacleId: string,
  status: 'in_progress' | 'awaiting_retest',
): Promise<void> {
  await request(app)
    .patch(`/api/obstacles/${obstacleId}/status`)
    .set('Authorization', `Bearer ${inspectorToken}`)
    .send({ status })
    .expect(200);
}

async function getPoint(pointId: string) {
  const response = await request(app)
    .get(`/api/handover-points/${pointId}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);
  return response.body.point;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-handover-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');

  const passwordHash = await bcrypt.hash('Handover@123', 10);
  const [admin, inspector, otherInspector] = await UserModel.create([
    { username: 'ho-admin', email: 'ho-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الاستلام', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'ho-inspector', email: 'ho-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الاستلام', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'ho-inspector-2', email: 'ho-inspector-2@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس آخر', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'ho-executive', email: 'ho-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الجامعة', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
  ]);
  adminId = admin._id.toString();
  inspectorId = inspector._id.toString();
  void otherInspector;
  adminToken = await login('ho-admin');
  inspectorToken = await login('ho-inspector');
  otherInspectorToken = await login('ho-inspector-2');
  executiveToken = await login('ho-executive');

  const building = await BuildingModel.create({
    code: 'G', nameAr: 'مبنى الطب', nameEn: 'Medicine', facultyAr: 'الطب',
    isOutdoorZone: false, fiberConnectivity: 'dual_path', mdfCount: 1, sortOrder: 7,
  });
  buildingId = building._id.toString();
  const system = await SystemCategoryModel.create({
    code: 'ACS', nameAr: 'التحكم في الدخول', shortToken: 'ACS',
    domainGroup: 'low_current', isActive: true,
  });
  systemId = system._id.toString();
  // A second, never-approved scope so import/mutation tests can run after the
  // G/ACS plan is approved without tripping the R2-004/R2-005 lock.
  const building2 = await BuildingModel.create({
    code: 'G2', nameAr: 'مبنى ثانٍ', nameEn: 'Second', facultyAr: 'الطب',
    isOutdoorZone: false, fiberConnectivity: 'single_path', mdfCount: 1, sortOrder: 8,
  });
  building2Id = building2._id.toString();
  const system2 = await SystemCategoryModel.create({
    code: 'ACS2', nameAr: 'نظام ثانٍ', shortToken: 'ACS2',
    domainGroup: 'low_current', isActive: true,
  });
  system2Id = system2._id.toString();
  const vendor = await VendorModel.create({
    code: 'TELETECH', name: 'Teletech', assignedSystemCodes: ['ACS'],
    contactEngineerName: 'مهندس المقاول', phone: '01000000000', email: 'vendor@example.com', isActive: true,
  });
  vendorId = vendor._id.toString();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('offline sync engine outcomes (T055)', () => {
  it('applies a passed inspection, then returns duplicate_noop on batch replay', async () => {
    const pointId = await createPoint('HP-T-001');
    const op = inspectionOp(pointId, 'passed');
    const first = await sync(inspectorToken, [op]).expect(200);
    expect(first.body.results[0].outcome).toBe('applied');
    expect(first.body.results[0].pointStatus).toBe('passed');
    expect(first.body.results[0].pointRevision).toBe(2);

    const replay = await sync(inspectorToken, [op]).expect(200);
    expect(replay.body.results[0].outcome).toBe('duplicate_noop');
    expect(replay.body.results[0].pointRevision).toBe(2);

    const { InspectionRecordModel } = await import('../src/models/inspection-record.model.js');
    expect(await InspectionRecordModel.countDocuments({ handoverPointId: pointId })).toBe(1);
  });

  it('holds a blocked inspection at awaiting_photos until its photo lands, then applies it', async () => {
    const pointId = await createPoint('HP-T-002');
    const clientPhotoId = randomUUID();
    const op = blockedOp(pointId, { clientPhotoIds: [clientPhotoId] });

    const held = await sync(inspectorToken, [op]).expect(200);
    expect(held.body.results[0].outcome).toBe('awaiting_photos');
    const heldPoint = await getPoint(pointId);
    expect(heldPoint.status).toBe('pending');
    expect(heldPoint.activeObstacles).toHaveLength(0);

    await uploadPhoto(inspectorToken, clientPhotoId, op.clientOperationId).expect(201);
    const applied = await sync(inspectorToken, [op]).expect(200);
    expect(applied.body.results[0].outcome).toBe('applied');
    expect(applied.body.results[0].pointStatus).toBe('blocked');
    expect(applied.body.results[0].obstacleId).toBeTruthy();

    const blockedPoint = await getPoint(pointId);
    expect(blockedPoint.activeObstacles).toHaveLength(1);
    // Point payloads embed obstacle summaries now; evidence lives on the
    // obstacle document (second-pass audit DTO slimming).
    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    const storedObstacle = await ObstacleModel.findById(
      blockedPoint.activeObstacles[0].id,
    ).lean();
    expect(storedObstacle?.evidenceFileIds).toHaveLength(1);

    const { StoredFileModel } = await import('../src/models/stored-file.model.js');
    const stored = await StoredFileModel.findOne({ clientPhotoId });
    expect(stored?.isOrphanCandidate).toBe(false);
  });

  it('never applies a blocked inspection that references no photo at all', async () => {
    const pointId = await createPoint('HP-T-003');
    const held = await sync(inspectorToken, [blockedOp(pointId)]).expect(200);
    expect(held.body.results[0].outcome).toBe('awaiting_photos');
    expect((await getPoint(pointId)).status).toBe('pending');
  });

  it('preserves an active blocked state against an offline passed attempt', async () => {
    const pointId = await createPoint('HP-T-004');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    await sync(inspectorToken, [blocked]).expect(200);

    const stalePassed = inspectionOp(pointId, 'passed', { baseRevision: 1 });
    const result = await sync(inspectorToken, [stalePassed]).expect(200);
    expect(result.body.results[0].outcome).toBe('conflict_preserved_blocked');
    const point = await getPoint(pointId);
    expect(point.status).toBe('blocked');
    expect(point.activeObstacles).toHaveLength(1);

    const { NotificationModel } = await import('../src/models/notification.model.js');
    const adminBell = await NotificationModel.findOne({
      recipientUserId: adminId,
      kind: 'sync_conflict',
    });
    expect(adminBell).not.toBeNull();
  });

  it('creates a conflict_review obstacle instead of regressing a passed point', async () => {
    const pointId = await createPoint('HP-T-005');
    await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);

    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const result = await sync(inspectorToken, [{ ...blocked, baseRevision: 1 }]).expect(200);
    expect(result.body.results[0].outcome).toBe('conflict_review_created');
    const point = await getPoint(pointId);
    expect(point.status).toBe('passed');

    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    const obstacle = await ObstacleModel.findById(result.body.results[0].obstacleId);
    expect(obstacle?.status).toBe('conflict_review');

    // Confirming the review opens the obstacle and blocks the point.
    const confirmed = await request(app)
      .post(`/api/obstacles/${obstacle!._id.toString()}/resolve-conflict`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'confirm', notes: 'تأكد العطل ميدانياً' })
      .expect(200);
    expect(confirmed.body.obstacle.status).toBe('open');
    expect((await getPoint(pointId)).status).toBe('blocked');

    // R2-026: confirming writes two audit entries — the obstacle and the point.
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const audits = await AuditEntryModel.find({
      notes: 'تأكد العطل ميدانياً',
      entityId: { $in: [obstacle!._id.toString(), pointId] },
    }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.map((entry) => entry.entityType).sort()).toEqual([
      'handover_point',
      'obstacle',
    ]);
    const pointAudit = audits.find((entry) => entry.entityType === 'handover_point');
    expect(pointAudit?.previousState).toMatchObject({ status: 'passed' });
    expect(pointAudit?.newState).toMatchObject({ status: 'blocked' });
    const beforeRevision = (pointAudit?.previousState as { revision: number }).revision;
    const afterRevision = (pointAudit?.newState as { revision: number }).revision;
    expect(afterRevision).toBe(beforeRevision + 1);
  });

  it('discarding a conflict review closes the obstacle and keeps the point passed', async () => {
    const pointId = await createPoint('HP-T-006');
    await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const result = await sync(inspectorToken, [{ ...blocked, baseRevision: 1 }]).expect(200);
    const obstacleId = result.body.results[0].obstacleId as string;

    const discarded = await request(app)
      .post(`/api/obstacles/${obstacleId}/resolve-conflict`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ decision: 'discard', notes: 'بلاغ مكرر' })
      .expect(200);
    expect(discarded.body.obstacle.status).toBe('closed');
    const { ObstacleModel: ObstacleModelForDiscard } = await import(
      '../src/models/obstacle.model.js'
    );
    expect(
      (await ObstacleModelForDiscard.findById(discarded.body.obstacle.id))?.conflictResolution,
    ).toBe('discarded');
    expect((await getPoint(pointId)).status).toBe('passed');
  });

  it('rejects batches larger than 50 operations', async () => {
    const pointId = await createPoint('HP-T-007');
    const operations = Array.from({ length: 51 }, () => inspectionOp(pointId, 'passed'));
    await sync(inspectorToken, operations).expect(422);
  });
});

describe('baseRevision two-way conflict gating (BUG-002)', () => {
  it('applies an ONLINE blocked inspection against a current-revision passed point', async () => {
    const pointId = await createPoint('HP-T-501');
    await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);
    const passed = await getPoint(pointId);
    expect(passed.status).toBe('passed');

    const op = blockedOp(pointId);
    const clientPhotoId = randomUUID();
    await uploadPhoto(inspectorToken, clientPhotoId, op.clientOperationId).expect(201);

    const applied = await request(app)
      .post('/api/inspections')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        ...op,
        baseRevision: passed.revision,
        clientPhotoIds: [clientPhotoId],
      })
      .expect(200);
    expect(applied.body.result.outcome).toBe('applied');
    expect(applied.body.result.pointStatus).toBe('blocked');

    const blockedPoint = await getPoint(pointId);
    expect(blockedPoint.status).toBe('blocked');
    expect(blockedPoint.activeObstacles).toHaveLength(1);
    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    expect((await ObstacleModel.findById(applied.body.result.obstacleId))?.status).toBe('open');
  });

  it('routes an OFFLINE blocked inspection to conflict_review only when baseRevision is stale', async () => {
    const pointId = await createPoint('HP-T-502');
    await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);
    const stale = await blockedOpWithPhoto(pointId, inspectorToken);

    const result = await sync(inspectorToken, [{ ...stale, baseRevision: 1 }]).expect(200);
    expect(result.body.results[0].outcome).toBe('conflict_review_created');

    const point = await getPoint(pointId);
    expect(point.status).toBe('passed');
    expect(point.activeObstacles).toHaveLength(0);
    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    expect((await ObstacleModel.findById(result.body.results[0].obstacleId))?.status).toBe(
      'conflict_review',
    );
  });

  it('applies an OFFLINE blocked inspection captured at the current revision', async () => {
    const pointId = await createPoint('HP-T-503');
    await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);
    const current = await getPoint(pointId);
    const currentOp = await blockedOpWithPhoto(pointId, inspectorToken);

    const result = await sync(inspectorToken, [
      { ...currentOp, baseRevision: current.revision },
    ]).expect(200);
    expect(result.body.results[0].outcome).toBe('applied');

    const point = await getPoint(pointId);
    expect(point.status).toBe('blocked');
    expect(point.activeObstacles).toHaveLength(1);
    const { ObstacleModel: ObstacleModelForStatus } = await import(
      '../src/models/obstacle.model.js'
    );
    expect(
      (await ObstacleModelForStatus.findById(point.activeObstacles[0].id))?.status,
    ).toBe('open');
  });
});

describe('obstacle re-tests (T055/T058)', () => {
  it('forbids a re-test by a non-assigned inspector, allows the assigned one', async () => {
    const pointId = await createPoint('HP-T-101');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    const obstacleId = applied.body.results[0].obstacleId as string;

    await request(app)
      .post(`/api/obstacles/${obstacleId}/retest`)
      .set('Authorization', `Bearer ${otherInspectorToken}`)
      .send({
        clientOperationId: randomUUID(),
        baseRevision: 2,
        result: 'passed',
        resolutionNotes: 'تم الإصلاح',
        clientPhotoIds: [],
      })
      .expect(403);

    await markObstacleStatus(obstacleId, 'in_progress');
    const retested = await request(app)
      .post(`/api/obstacles/${obstacleId}/retest`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        clientOperationId: randomUUID(),
        baseRevision: 2,
        result: 'passed',
        resolutionNotes: 'تم الإصلاح والتحقق',
        clientPhotoIds: [],
      })
      .expect(200);
    expect(retested.body.obstacle.status).toBe('closed');
    expect((await getPoint(pointId)).status).toBe('passed');
  });

  it('fails the whole sync batch with 403 when a re-test is unauthorized', async () => {
    const pointId = await createPoint('HP-T-102');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    const obstacleId = applied.body.results[0].obstacleId as string;

    const retestOp: SyncOp = {
      operationType: 'obstacle_retest',
      clientOperationId: randomUUID(),
      handoverPointId: pointId,
      targetObstacleId: obstacleId,
      baseRevision: 2,
      result: 'passed',
      resolutionNotes: 'تم الإصلاح',
      clientPhotoIds: [],
      capturedAt: new Date().toISOString(),
    };
    await sync(otherInspectorToken, [retestOp]).expect(403);
    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    expect((await ObstacleModel.findById(obstacleId))?.status).toBe('open');
  });

  it('passes the point only when its LAST obstacle closes', async () => {
    const pointId = await createPoint('HP-T-103');
    const first = await blockedOpWithPhoto(pointId, inspectorToken);
    const firstResult = await sync(inspectorToken, [first]).expect(200);
    const second = await blockedOpWithPhoto(pointId, inspectorToken);
    const secondResult = await sync(inspectorToken, [{ ...second, baseRevision: 2 }]).expect(200);
    const firstObstacleId = firstResult.body.results[0].obstacleId as string;
    const secondObstacleId = secondResult.body.results[0].obstacleId as string;
    expect((await getPoint(pointId)).activeObstacles).toHaveLength(2);

    const retest = async (obstacleId: string) => {
      await markObstacleStatus(obstacleId, 'in_progress');
      return request(app)
        .post(`/api/obstacles/${obstacleId}/retest`)
        .set('Authorization', `Bearer ${inspectorToken}`)
        .send({
          clientOperationId: randomUUID(),
          baseRevision: 3,
          result: 'passed',
          resolutionNotes: 'أُصلح وتحقق منه',
          clientPhotoIds: [],
        })
        .expect(200);
    };

    await retest(firstObstacleId);
    expect((await getPoint(pointId)).status).toBe('blocked');
    await retest(secondObstacleId);
    expect((await getPoint(pointId)).status).toBe('passed');
  });

  it('returns a failed re-test obstacle to in_progress', async () => {
    const pointId = await createPoint('HP-T-104');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    const obstacleId = applied.body.results[0].obstacleId as string;

    await markObstacleStatus(obstacleId, 'in_progress');
    const retested = await request(app)
      .post(`/api/obstacles/${obstacleId}/retest`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        clientOperationId: randomUUID(),
        baseRevision: 2,
        result: 'blocked',
        resolutionNotes: 'ما زال العطل قائماً',
        clientPhotoIds: [],
      })
      .expect(200);
    expect(retested.body.obstacle.status).toBe('in_progress');
    expect((await getPoint(pointId)).status).toBe('blocked');
  });

  it('rejects a re-test of a newly opened obstacle until it has started (R2-016)', async () => {
    const pointId = await createPoint('HP-T-106');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    const obstacleId = applied.body.results[0].obstacleId as string;

    const rejected = await request(app)
      .post(`/api/obstacles/${obstacleId}/retest`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        clientOperationId: randomUUID(),
        baseRevision: 2,
        result: 'passed',
        resolutionNotes: 'محاولة إعادة فحص مبكرة',
        clientPhotoIds: [],
      })
      .expect(409);
    expect(rejected.body.error.code).toBe('CONFLICT');
    expect(rejected.body.error.messageAr).toContain('قيد المعالجة');

    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    expect((await ObstacleModel.findById(obstacleId))?.status).toBe('open');
    const { InspectionRecordModel } = await import('../src/models/inspection-record.model.js');
    expect(
      await InspectionRecordModel.countDocuments({
        targetObstacleId: obstacleId,
        inspectionType: 'obstacle_retest',
      }),
    ).toBe(0);

    // Forward progression unlocks the re-test.
    await markObstacleStatus(obstacleId, 'in_progress');
    await request(app)
      .post(`/api/obstacles/${obstacleId}/retest`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        clientOperationId: randomUUID(),
        baseRevision: 2,
        result: 'passed',
        resolutionNotes: 'أُصلح بعد بدء المعالجة',
        clientPhotoIds: [],
      })
      .expect(200);
  });

  it('enforces the forward-only obstacle status chain', async () => {
    const pointId = await createPoint('HP-T-105');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    const obstacleId = applied.body.results[0].obstacleId as string;

    await request(app)
      .patch(`/api/obstacles/${obstacleId}/status`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ status: 'awaiting_retest' })
      .expect(422);
    const inProgress = await request(app)
      .patch(`/api/obstacles/${obstacleId}/status`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ status: 'in_progress' })
      .expect(200);
    expect(inProgress.body.obstacle.status).toBe('in_progress');
    const awaiting = await request(app)
      .patch(`/api/obstacles/${obstacleId}/status`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ status: 'awaiting_retest' })
      .expect(200);
    expect(awaiting.body.obstacle.status).toBe('awaiting_retest');
  });
});

describe('handover point map-marker RBAC (R2-017)', () => {
  it('forbids executive marker mutation and allows admin/inspector', async () => {
    const pointId = await createPoint('HP-T-901', inspectorId, {
      buildingId: building2Id,
      systemId: system2Id,
    });
    const marker = { pageNumber: 1, xPercent: 12, yPercent: 34 };

    const forbidden = await request(app)
      .patch(`/api/handover-points/${pointId}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .send({ mapMarker: marker })
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    expect((await getPoint(pointId)).mapMarker ?? null).toBeNull();

    const inspectorPatch = await request(app)
      .patch(`/api/handover-points/${pointId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ mapMarker: marker })
      .expect(200);
    expect(inspectorPatch.body.point.mapMarker).toMatchObject(marker);

    const adminPatch = await request(app)
      .patch(`/api/handover-points/${pointId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ mapMarker: { ...marker, xPercent: 56 } })
      .expect(200);
    expect(adminPatch.body.point.mapMarker.xPercent).toBe(56);
  });
});

describe('inspection photo upload auditing (R2-021)', () => {
  it('audits once per newly created file and not on idempotent retries', async () => {
    const clientPhotoId = randomUUID();
    const clientOperationId = randomUUID();
    const first = await uploadPhoto(inspectorToken, clientPhotoId, clientOperationId).expect(201);
    const fileId = first.body.fileId as string;

    await uploadPhoto(inspectorToken, clientPhotoId, clientOperationId).expect(200);

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    expect(
      await AuditEntryModel.countDocuments({ entityType: 'inspection', entityId: fileId }),
    ).toBe(1);
  });
});

describe('concurrent duplicate sync (BUG-008)', () => {
  it('returns applied + duplicate_noop with zero 500s when the same operation races', async () => {
    const pointId = await createPoint('HP-T-801');
    const op = inspectionOp(pointId, 'passed');

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => sync(inspectorToken, [op])),
    );
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(['applied', 'duplicate_noop']).toContain(response.body.results[0].outcome);
    }
    expect(
      responses.filter((response) => response.body.results[0].outcome === 'applied'),
    ).toHaveLength(1);

    const { InspectionRecordModel } = await import('../src/models/inspection-record.model.js');
    expect(
      await InspectionRecordModel.countDocuments({ clientOperationId: op.clientOperationId }),
    ).toBe(1);
    expect((await getPoint(pointId)).revision).toBe(2);
  });
});

describe('concurrent obstacle code allocation (BUG-011)', () => {
  it('hands out a unique OBS code to every concurrent blocked inspection', async () => {
    const pointIds: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      pointIds.push(await createPoint(`HP-T-81${index}`));
    }
    const ops = await Promise.all(
      pointIds.map((pointId) => blockedOpWithPhoto(pointId, inspectorToken)),
    );

    const responses = await Promise.all(ops.map((op) => sync(inspectorToken, [op])));
    const obstacleIds: string[] = [];
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body.results[0].outcome).toBe('applied');
      obstacleIds.push(response.body.results[0].obstacleId as string);
    }

    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    const obstacles = await ObstacleModel.find({ _id: { $in: obstacleIds } });
    expect(obstacles).toHaveLength(5);
    const codes = obstacles.map((obstacle) => obstacle.code);
    expect(new Set(codes).size).toBe(5);
  });
});

describe('photo ownership binding (BUG-009)', () => {
  it("rejects reusing another user's / another operation's photo id and never binds it", async () => {
    const pointId = await createPoint('HP-T-821');
    const op = blockedOp(pointId);
    const clientPhotoId = randomUUID();

    await uploadPhoto(inspectorToken, clientPhotoId, op.clientOperationId).expect(201);

    // A second inspector cannot claim the same upload key...
    await uploadPhoto(otherInspectorToken, clientPhotoId, op.clientOperationId).expect(409);
    // ...nor can the owner reuse it for a different operation.
    await uploadPhoto(inspectorToken, clientPhotoId, randomUUID()).expect(409);
    // ...and the foreign inspector cannot bind it through a sync batch.
    await sync(otherInspectorToken, [
      blockedOp(pointId, { clientPhotoIds: [clientPhotoId] }),
    ]).expect(409);

    // The legitimate owner still applies normally.
    const applied = await sync(inspectorToken, [{ ...op, clientPhotoIds: [clientPhotoId] }]).expect(
      200,
    );
    expect(applied.body.results[0].outcome).toBe('applied');
  });
});

describe('handover point list batching (BUG-013)', () => {
  it('returns every active obstacle and lock flag from one list request', async () => {
    const pointId = await createPoint('HP-T-831');
    const blocked = await blockedOpWithPhoto(pointId, inspectorToken);
    const applied = await sync(inspectorToken, [blocked]).expect(200);
    expect(applied.body.results[0].outcome).toBe('applied');

    const list = await request(app)
      .get(`/api/handover-points?buildingId=${buildingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const item = (list.body.points as Array<{ id: string; isLocked: boolean; activeObstacles: unknown[] }>).find(
      (point) => point.id === pointId,
    );
    expect(item).toBeDefined();
    expect(item!.isLocked).toBe(false);
    expect(item!.activeObstacles).toHaveLength(1);
  });
});

describe('handover plans, approval snapshot & locking (T056/T057)', () => {
  it('gates approval below 100% unless exception notes are documented', async () => {
    await createPlan();
    const pendingPointId = await createPoint('HP-T-201');
    // Create the point used by the lock assertions BEFORE approval; after
    // approval the same scope is locked and creation must be rejected.
    lockedPointId = await createPoint('HP-T-202');
    const plans = await request(app)
      .get('/api/handover-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const plan = plans.body.plans[0];
    expect(plan.plannedPointCount).toBe(10);
    expect(plan.completionPct).toBeLessThan(100);

    await request(app)
      .post(`/api/handover-plans/${plan.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(422);

    const approved = await request(app)
      .post(`/api/handover-plans/${plan.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exceptionNotes: 'اعتماد مشروط بمتابعة النقاط المتبقية' })
      .expect(201);
    expect(approved.body.plan.approvalStatus).toBe('approved');
    expect(approved.body.snapshotId).toBeTruthy();
    void pendingPointId;
  });

  it('locks points after approval: sync is rejected_locked and PATCH returns 409', async () => {
    const pointId = lockedPointId;
    const point = await getPoint(pointId);
    expect(point.isLocked).toBe(true);

    const list = await request(app)
      .get(`/api/handover-points?buildingId=${buildingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const listed = (list.body.points as Array<{ id: string; isLocked: boolean }>).find(
      (item) => item.id === pointId,
    );
    expect(listed?.isLocked).toBe(true);

    const locked = await sync(inspectorToken, [inspectionOp(pointId, 'passed')]).expect(200);
    expect(locked.body.results[0].outcome).toBe('rejected_locked');
    expect((await getPoint(pointId)).status).toBe('pending');

    await request(app)
      .patch(`/api/handover-points/${pointId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ titleAr: 'عنوان جديد' })
      .expect(409);

    // R2-004: creating a new point inside the locked scope must be rejected
    // inside the audited transaction and leave the collection unchanged.
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const beforeCount = await HandoverPointModel.countDocuments({ buildingId, systemId });
    const createAttempt = await request(app)
      .post('/api/handover-points')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'HP-T-203',
        buildingId,
        systemId,
        titleAr: 'نقطة داخل نطاق مقفل',
        descriptionAr: '',
      })
      .expect(409);
    expect(createAttempt.body.error.code).toBe('CONFLICT');
    expect(await HandoverPointModel.countDocuments({ buildingId, systemId })).toBe(beforeCount);
    expect(await HandoverPointModel.countDocuments({ code: 'HP-T-203' })).toBe(0);
  });

  it('keeps the snapshot frozen while exception notes append to it', async () => {
    const plans = await request(app)
      .get('/api/handover-plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const plan = plans.body.plans[0];
    const { HandoverApprovalSnapshotModel } = await import(
      '../src/models/handover-approval-snapshot.model.js'
    );
    const before = await HandoverApprovalSnapshotModel.findById(plan.approvalSnapshotId).lean();
    expect(before).not.toBeNull();
    const rosterBefore = JSON.stringify(before!.pointRosterSnapshot);
    const metricsBefore = JSON.stringify(before!.summaryMetrics);

    const updated = await request(app)
      .patch(`/api/handover-plans/${plan.id}/exception-notes`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ exceptionNotes: 'ملاحظة لاحقة موثقة' })
      .expect(200);
    expect(updated.body.plan.exceptionNotes).toContain('ملاحظة لاحقة موثقة');

    const after = await HandoverApprovalSnapshotModel.findById(plan.approvalSnapshotId).lean();
    expect(JSON.stringify(after!.pointRosterSnapshot)).toBe(rosterBefore);
    expect(JSON.stringify(after!.summaryMetrics)).toBe(metricsBefore);
    expect(after!.exceptionNotes).toContain('ملاحظة لاحقة موثقة');

    // A regular plan PATCH stays forbidden after approval.
    await request(app)
      .patch(`/api/handover-plans/${plan.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ plannedPointCount: 99 })
      .expect(409);
  });

  it('serves the mine=true offline bootstrap with revision and active obstacles', async () => {
    const mine = await request(app)
      .get('/api/handover-points?mine=true')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    expect(mine.body.points.length).toBeGreaterThan(0);
    for (const point of mine.body.points) {
      expect(point.assignedInspectorId).toBe(inspectorId);
      expect(typeof point.revision).toBe('number');
      expect(Array.isArray(point.activeObstacles)).toBe(true);
    }
    const others = await request(app)
      .get('/api/handover-points?mine=true')
      .set('Authorization', `Bearer ${otherInspectorToken}`)
      .expect(200);
    expect(others.body.points).toHaveLength(0);
  });

  it('imports points from Excel with loud per-row errors', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('points');
    sheet.addRow(['code', 'titleAr', 'buildingCode', 'systemCode', 'responsibleVendorCode']);
    sheet.addRow(['HP-T-301', 'نقطة مستوردة', 'G2', 'ACS2', 'TELETECH']);
    sheet.addRow(['HP-T-302', 'نقطة بمبنى غير معروف', 'ZZ', 'ACS2', 'TELETECH']);
    const buffer = await workbook.xlsx.writeBuffer();

    const response = await request(app)
      .post('/api/handover-points/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from(buffer), 'points.xlsx')
      .expect(200);
    expect(response.body.result.createdCount).toBe(1);
    expect(response.body.result.rowErrors).toHaveLength(1);
    expect(response.body.result.rowErrors[0].rowNumber).toBe(3);
  });

  // R2-005 regression: an import that touches an approved (locked) scope must
  // fail as a whole before any insert, including rows that target unlocked
  // scopes, so a failed import can never leave partial points behind.
  it('rejects an import touching a locked scope with 409 LOCKED_SCOPE and creates nothing', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('points');
    sheet.addRow(['code', 'titleAr', 'buildingCode', 'systemCode', 'responsibleVendorCode']);
    sheet.addRow(['HP-T-303', 'صف في نطاق مقفل', 'G', 'ACS', 'TELETECH']);
    sheet.addRow(['HP-T-304', 'صف في نطاق مفتوح', 'G2', 'ACS2', 'TELETECH']);
    const buffer = await workbook.xlsx.writeBuffer();

    const response = await request(app)
      .post('/api/handover-points/import-excel')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from(buffer), 'points-locked.xlsx')
      .expect(409);
    expect(response.body.error.code).toBe('LOCKED_SCOPE');

    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    expect(await HandoverPointModel.countDocuments({ code: { $in: ['HP-T-303', 'HP-T-304'] } })).toBe(0);
  });

  it('blocks executives from submitting inspections', async () => {
    const pointId = await createPoint('HP-T-401', null, {
      buildingId: building2Id,
      systemId: system2Id,
    });
    await sync(executiveToken, [inspectionOp(pointId, 'passed')]).expect(403);
  });
});
