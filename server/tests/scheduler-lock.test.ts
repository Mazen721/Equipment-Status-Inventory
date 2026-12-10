import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// R2-027: the scheduler's singleton lock must survive concurrent first-time
// upserts (E11000 = another instance won), allow takeover only after the lease
// expires, and renew its lease while a long job is still running.

let mongoServer: MongoMemoryServer;

const locks = () => mongoose.connection.collection('schedulerlocks');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-scheduler-lock'));
});

beforeEach(async () => {
  await locks().deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('withJobLock (R2-027)', () => {
  it('treats a concurrent acquire as "lock already held" and releases cleanly', async () => {
    const { withJobLock } = await import('../src/jobs/scheduler.js');
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });

    const first = withJobLock(
      'concurrent-job',
      async () => {
        started();
        await gate;
        return 'first';
      },
      { leaseMs: 60_000, heartbeatMs: 0 },
    );
    await running;

    // Second instance loses the upsert race / sees a fresh lease.
    expect(
      await withJobLock('concurrent-job', async () => 'second', {
        leaseMs: 60_000,
        heartbeatMs: 0,
      }),
    ).toBeUndefined();

    release();
    expect(await first).toBe('first');

    // Once released, the next instance may run.
    expect(
      await withJobLock('concurrent-job', async () => 'third', {
        leaseMs: 60_000,
        heartbeatMs: 0,
      }),
    ).toBe('third');
  });

  it('lets another instance take over only after the lease expires', async () => {
    const { withJobLock } = await import('../src/jobs/scheduler.js');
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });

    const first = withJobLock(
      'lease-job',
      async () => {
        started();
        await gate;
        return 'first';
      },
      { leaseMs: 60_000, heartbeatMs: 0 },
    );
    await running;

    // Simulate a crashed owner whose lease has run out.
    await locks().updateOne(
      { _id: 'lease-job' },
      { $set: { expiresAt: new Date(Date.now() - 1_000) } },
    );
    expect(
      await withJobLock('lease-job', async () => 'takeover', {
        leaseMs: 60_000,
        heartbeatMs: 0,
      }),
    ).toBe('takeover');

    release();
    expect(await first).toBe('first');
  });

  it('renews the lease with a heartbeat so a long job is not overlapped', async () => {
    const { withJobLock } = await import('../src/jobs/scheduler.js');
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });

    const first = withJobLock(
      'heartbeat-job',
      async () => {
        started();
        await gate;
        return 'long';
      },
      { leaseMs: 150, heartbeatMs: 40 },
    );
    await running;
    const before = await locks().findOne({ _id: 'heartbeat-job' });

    // Wait past the original lease; only the heartbeat can keep it alive.
    await sleep(250);
    const after = await locks().findOne({ _id: 'heartbeat-job' });
    expect(after).not.toBeNull();
    expect(after!.expiresAt.getTime()).toBeGreaterThan(before!.expiresAt.getTime());
    expect(
      await withJobLock('heartbeat-job', async () => 'overlap', {
        leaseMs: 150,
        heartbeatMs: 0,
      }),
    ).toBeUndefined();

    release();
    expect(await first).toBe('long');
    expect(await locks().findOne({ _id: 'heartbeat-job' })).toBeNull();
  });
});
