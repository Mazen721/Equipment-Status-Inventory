import mongoose, { Schema } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// R2-020: on standalone MongoDB the audit write cannot share a transaction with
// the mutation. The persisted outbox must (a) exist before the mutation runs,
// (b) survive an audit failure, and (c) be drainable later without duplicating
// audit entries.

let mongoServer: MongoMemoryServer;

const WidgetModel = mongoose.model(
  'AuditOutboxTestWidget',
  new Schema({ label: { type: String, required: true } }, { timestamps: true }),
);

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-audit-outbox-test'));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('audit outbox on standalone MongoDB (R2-020)', () => {
  it('records intent before the mutation, survives an audit failure, then drains', async () => {
    const { runAudited, drainAuditOutbox } = await import('../src/services/audit.service.js');
    const { AuditOutboxModel } = await import('../src/models/audit-outbox.model.js');
    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');

    await AuditOutboxModel.deleteMany({});
    await AuditEntryModel.deleteMany({ actionAr: 'R2-020 test audit' });

    // Warm-up: force the service onto its standalone (no transactions) path.
    // The write must carry the session, otherwise an empty transaction can
    // commit successfully on standalone and hide the unsupported path.
    await runAudited(
      async (session) =>
        WidgetModel.create([{ label: 'warmup-r2-020' }], session ? { session } : undefined),
      () => [],
    );
    await AuditOutboxModel.deleteMany({});
    await WidgetModel.deleteMany({ label: 'warmup-r2-020' });

    let intentVisibleDuringMutation = false;
    const auditWrite = vi
      .spyOn(AuditEntryModel, 'create')
      .mockRejectedValueOnce(new Error('simulated crash before audit write'));

    const result = await runAudited(
      async () => {
        intentVisibleDuringMutation =
          (await AuditOutboxModel.countDocuments({ status: 'pending' })) > 0;
        return WidgetModel.create({ label: 'widget-r2-020' });
      },
      () => [
        {
          actor: {
            id: new mongoose.Types.ObjectId().toString(),
            nameAr: 'مستخدم اختبار',
            role: 'admin',
          },
          entityType: 'system',
          entityId: 'r2-020',
          actionAr: 'R2-020 test audit',
          tone: 'standard',
        },
      ],
    );
    auditWrite.mockRestore();

    expect(intentVisibleDuringMutation).toBe(true);
    expect(result.label).toBe('widget-r2-020');
    expect(await WidgetModel.countDocuments({ label: 'widget-r2-020' })).toBe(1);

    const pending = await AuditOutboxModel.find({ status: 'pending' });
    expect(pending).toHaveLength(1);
    expect(pending[0]!.entries).toHaveLength(1);
    expect(await AuditEntryModel.countDocuments({ actionAr: 'R2-020 test audit' })).toBe(0);

    const drained = await drainAuditOutbox();
    expect(drained.dispatched).toBe(1);
    expect(drained.remainingPending).toBe(0);
    expect(await AuditEntryModel.countDocuments({ actionAr: 'R2-020 test audit' })).toBe(1);
    expect((await AuditOutboxModel.findById(pending[0]!._id))?.status).toBe('dispatched');

    // Draining again is a no-op (idempotent).
    const secondDrain = await drainAuditOutbox();
    expect(secondDrain.dispatched).toBe(0);
    expect(await AuditEntryModel.countDocuments({ actionAr: 'R2-020 test audit' })).toBe(1);
  });
});
