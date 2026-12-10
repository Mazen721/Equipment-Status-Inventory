import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// R2-025: a HandoverApprovalSnapshot is frozen at approval time. Only
// exceptionNotes may be appended afterwards; every other write must fail at
// the model layer, not just be silently ignored.

let mongoServer: MongoMemoryServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-approval-snapshot-immutability'));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function createSnapshot() {
  const { HandoverApprovalSnapshotModel } = await import(
    '../src/models/handover-approval-snapshot.model.js'
  );
  const id = () => new mongoose.Types.ObjectId();
  const pointId = id();
  return HandoverApprovalSnapshotModel.create({
    handoverPlanId: id(),
    buildingId: id(),
    buildingCode: 'A',
    buildingNameAr: 'مبنى A',
    systemId: id(),
    systemCode: 'CCTV',
    systemNameAr: 'كاميرات المراقبة',
    approvedById: id(),
    approvedByNameAr: 'مدير الاعتماد',
    approvedAt: new Date('2026-01-01T10:00:00+02:00'),
    summaryMetrics: {
      plannedPointCount: 1,
      totalPoints: 1,
      passedPoints: 1,
      blockedPoints: 0,
      notTestablePoints: 0,
      closedObstacles: 0,
      openExceptionObstacles: 0,
    },
    pointRosterSnapshot: [
      {
        handoverPointId: pointId,
        code: 'HP-1',
        titleAr: 'نقطة',
        status: 'passed',
        revision: 2,
      },
    ],
    obstacleLogSnapshot: [],
  });
}

describe('HandoverApprovalSnapshot immutability (R2-025)', () => {
  it('rejects mutating frozen fields on save but allows appending exception notes', async () => {
    const { HandoverApprovalSnapshotModel } = await import(
      '../src/models/handover-approval-snapshot.model.js'
    );
    const snapshot = await createSnapshot();

    // Roster mutation is rejected loudly.
    snapshot.pointRosterSnapshot[0]!.status = 'blocked';
    await expect(snapshot.save()).rejects.toThrow(/مجمّدة/);
    expect(
      (await HandoverApprovalSnapshotModel.findById(snapshot._id))!.pointRosterSnapshot[0]!.status,
    ).toBe('passed');

    // A frozen scalar is rejected too. Mongoose's `immutable` silently drops a
    // normal assignment, so force the path into the modified set to prove the
    // pre-save guard fails loudly rather than silently ignoring the write.
    const scalar = await HandoverApprovalSnapshotModel.findById(snapshot._id);
    (scalar as unknown as { _doc: { buildingCode: string } })._doc.buildingCode = 'HACKED';
    scalar!.markModified('buildingCode');
    await expect(scalar!.save()).rejects.toThrow(/مجمّدة/);

    // Appending exception notes is the one permitted post-approval write.
    const appendable = await HandoverApprovalSnapshotModel.findById(snapshot._id);
    appendable!.exceptionNotes = 'ملاحظة استثناء إدارية';
    await appendable!.save();
    expect((await HandoverApprovalSnapshotModel.findById(snapshot._id))!.exceptionNotes).toBe(
      'ملاحظة استثناء إدارية',
    );
  });

  it('rejects update queries outside exceptionNotes and allows the notes update', async () => {
    const snapshot = await createSnapshot();
    const { HandoverApprovalSnapshotModel } = await import(
      '../src/models/handover-approval-snapshot.model.js'
    );

    await expect(
      HandoverApprovalSnapshotModel.updateOne(
        { _id: snapshot._id },
        { $set: { pointRosterSnapshot: [] } },
      ),
    ).rejects.toThrow(/مجمّدة/);

    await expect(
      HandoverApprovalSnapshotModel.findOneAndUpdate(
        { _id: snapshot._id },
        { $set: { buildingCode: 'HACKED' } },
      ),
    ).rejects.toThrow(/مجمّدة/);

    await HandoverApprovalSnapshotModel.updateOne(
      { _id: snapshot._id },
      { $set: { exceptionNotes: 'ملاحظة عبر التحديث' } },
    );
    expect((await HandoverApprovalSnapshotModel.findById(snapshot._id))!.exceptionNotes).toBe(
      'ملاحظة عبر التحديث',
    );
  });
});
