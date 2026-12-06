import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const SERVER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED_SCRIPT = path.join(SERVER_DIR, 'dist', 'seed', 'index.js');

let mongoServer: MongoMemoryServer;
let mongoUri: string;
let uploadDir: string;

async function runSeed(extraEnv: Record<string, string> = {}): Promise<string> {
  const { stdout, stderr } = await execFileAsync('node', [SEED_SCRIPT], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: mongoUri,
      JWT_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      CLIENT_URL: 'http://localhost:5173',
      UPLOAD_DIR: uploadDir,
      SCHEDULER_ENABLED: 'false',
      SEED_DEMO_USERS: 'true',
      ...extraEnv,
    },
    maxBuffer: 16 * 1024 * 1024,
  });
  return `${stdout}\n${stderr}`;
}

function collection(name: string) {
  return mongoose.connection.collection(name);
}

beforeAll(async () => {
  await execFileAsync('npm', ['run', 'build'], { cwd: SERVER_DIR, maxBuffer: 16 * 1024 * 1024 });
  mongoServer = await MongoMemoryServer.create();
  mongoUri = mongoServer.getUri('mnu-seed-test');
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mnu-seed-uploads-'));
  await mongoose.connect(mongoUri);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('canonical MNU seed (T028–T032)', () => {
  it('seeds the exact verified counts from the real source files', async () => {
    const output = await runSeed();
    expect(output).toContain('spaces=241');
    expect(output).toContain('equipmentItems=33');
    expect(output).toContain('dcReadinessItems=7');
    expect(output).toContain('readinessItems=153');

    expect(await collection('spaces').countDocuments()).toBe(241);
    const perBuilding = await collection('spaces')
      .aggregate<{ _id: string; count: number }>([
        { $lookup: { from: 'buildings', localField: 'buildingId', foreignField: '_id', as: 'building' } },
        { $unwind: '$building' },
        { $group: { _id: '$building.code', count: { $sum: 1 } } },
      ])
      .toArray();
    const countsByBuilding = Object.fromEntries(perBuilding.map((row) => [row._id, row.count]));
    expect(countsByBuilding).toMatchObject({ A: 47, C: 23, D: 2, E: 55, F: 65, G: 41, DC: 3, B: 5 });

    expect(await collection('equipmentitems').countDocuments()).toBe(33);
    expect(
      await collection('equipmentitems').countDocuments({ status: 'delivered_not_approved' }),
    ).toBe(33);

    const dcItems = await collection('dcreadinessitems').find().toArray();
    expect(dcItems).toHaveLength(7);
    const connected = dcItems.find((item) => item.systemKey === 'internet_connectivity');
    expect(connected?.hasIssue).toBe(false);
    expect(dcItems.filter((item) => item.hasIssue === true)).toHaveLength(6);

    const readinessItems = await collection('readinessitems').find().toArray();
    expect(readinessItems).toHaveLength(153);
    expect(new Set(readinessItems.map((item) => item.subTableCode)).size).toBe(20);
    expect(readinessItems.every((item) => typeof item.promptAr === 'string' && item.promptAr.length > 0)).toBe(true);

    expect(await collection('users').countDocuments()).toBe(3);
    expect(await collection('handoverplans').countDocuments()).toBe(3);
    expect(await collection('handoverpoints').countDocuments()).toBe(14);
    expect(await collection('obstacles').countDocuments()).toBe(3);
    expect(await collection('floorplans').countDocuments()).toBe(1);
    expect(await collection('engineeringdocuments').countDocuments()).toBe(1);
  });

  it('applies the A218 realignment override and the Building G door mapping', async () => {
    const buildingA = await collection('buildings').findOne({ code: 'A' });
    const a218 = await collection('spaces').findOne({ buildingId: buildingA?._id, code: 'A218' });
    expect(a218?.attributes?.soundSystem?.state).toBe('unknown');
    expect(a218?.attributes?.electronicDoors?.state).toBe('manual_only');
    expect(a218?.attributes?.motorizedCurtains?.state).toBe('manual_only');
    expect(a218?.attributes?.automatedAttendance?.state).toBe('manual_only');
    expect(a218?.attributes?.lecturerLabComputers?.state).toBe('operating');
    expect(a218?.attributes?.lecturerLabComputers?.specNote).toBe('جهاز لينوفو صفري');

    const buildingG = await collection('buildings').findOne({ code: 'G' });
    const gSpaces = await collection('spaces').find({ buildingId: buildingG?._id }).toArray();
    expect(gSpaces).toHaveLength(41);
    expect(
      gSpaces.every((space) => space.attributes?.electronicDoors?.state === 'installed_inactive'),
    ).toBe(true);
  });

  it('is idempotent: a second run creates no duplicates', async () => {
    const output = await runSeed();
    expect(output).toContain('spaces: created=0');
    expect(await collection('spaces').countDocuments()).toBe(241);
    expect(await collection('equipmentitems').countDocuments()).toBe(33);
    expect(await collection('readinessitems').countDocuments()).toBe(153);
    expect(await collection('users').countDocuments()).toBe(3);
    expect(await collection('obstacles').countDocuments()).toBe(3);
  });

  it('never overwrites a user-edited record (skipped_user_modified)', async () => {
    const editedName = 'اسم معدّل يدوياً من المستخدم';
    const editResult = await collection('spaces').updateOne(
      { code: 'A004' },
      { $set: { nameAr: editedName, userModifiedAt: new Date() } },
    );
    expect(editResult.matchedCount).toBe(1);
    const output = await runSeed();
    expect(output).toMatch(/spaces: .*skipped_user_modified=[1-9]/);
    const a004 = await collection('spaces').findOne({ code: 'A004' });
    expect(a004?.nameAr).toBe(editedName);
    expect(await collection('spaces').countDocuments()).toBe(241);
  });

  it('does not create demo users when SEED_DEMO_USERS=false', async () => {
    await collection('users').deleteMany({});
    await runSeed({ SEED_DEMO_USERS: 'false' });
    expect(await collection('users').countDocuments()).toBe(0);
  });
});
