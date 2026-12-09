// SEED_DEMO_USERS gating for ALL demo content: with the flag off the seed
// must be exactly the canonical dataset (241/33+7/153) with ZERO demo
// handover/inspection content; with it on, the rich showcase appears and
// the live API reconciles against it (SC-004 + reports).
process.env.ENABLE_DEMO_LOGIN = 'true';

import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MongoClient } from 'mongodb';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

const execFileAsync = promisify(execFile);
// Run npm through cmd.exe on Windows: Node 20+ refuses to execFile a .cmd
// launcher directly (EINVAL), and `shell:true` triggers DEP0190. The argv is
// fixed and contains no user input, so the cmd string is safe.
function npmInvocation(args: string[]): { file: string; argv: string[] } {
  return process.platform === 'win32'
    ? {
        file: process.env.ComSpec ?? 'cmd.exe',
        argv: ['/d', '/c', ['npm', ...args].join(' ')],
      }
    : { file: 'npm', argv: args };
}
const SERVER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED_SCRIPT = path.join(SERVER_DIR, 'dist', 'seed', 'index.js');

let mongoServer: MongoMemoryServer;
let client: MongoClient;
let uploadDir: string;
let app: Express;
let executiveToken: string;

async function runSeed(dbName: string, seedDemoUsers: boolean): Promise<void> {
  await execFileAsync('node', [SEED_SCRIPT], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: mongoServer.getUri(dbName),
      JWT_SECRET: 'seed-demo-gating-test-secret-key-0123456789',
      CLIENT_URL: 'http://localhost:5173',
      UPLOAD_DIR: uploadDir,
      SCHEDULER_ENABLED: 'false',
      SEED_DEMO_USERS: String(seedDemoUsers),
    },
    maxBuffer: 16 * 1024 * 1024,
  });
}

function db(name: string) {
  return client.db(name);
}

beforeAll(async () => {
  const npmBuild = npmInvocation(['run', 'build']);
  await execFileAsync(npmBuild.file, npmBuild.argv, {
    cwd: SERVER_DIR,
    maxBuffer: 16 * 1024 * 1024,
  });
  mongoServer = await MongoMemoryServer.create();
  uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mnu-demo-gating-uploads-'));
  client = new MongoClient(mongoServer.getUri());
  await client.connect();

  await runSeed('mnu-demo-off', false);
  await runSeed('mnu-demo-on', true);

  await mongoose.connect(mongoServer.getUri('mnu-demo-on'));
  const { createApp } = await import('../src/app.js');
  app = createApp();
  const login = await request(app)
    .post('/api/auth/demo-login')
    .send({ role: 'executive' })
    .expect(200);
  executiveToken = login.body.token as string;
});

afterAll(async () => {
  await mongoose.disconnect();
  await client.close();
  await mongoServer.stop();
});

describe('seed demo gating', () => {
  it('flag OFF: canonical counts only, zero demo handover/inspection content', async () => {
    const off = db('mnu-demo-off');
    expect(await off.collection('spaces').countDocuments()).toBe(241);
    expect(await off.collection('equipmentitems').countDocuments()).toBe(33);
    expect(await off.collection('dcreadinessitems').countDocuments()).toBe(7);
    expect(await off.collection('readinessitems').countDocuments()).toBe(153);
    expect(await off.collection('users').countDocuments()).toBe(0);
    expect(await off.collection('handoverplans').countDocuments()).toBe(0);
    expect(await off.collection('handoverpoints').countDocuments()).toBe(0);
    expect(await off.collection('obstacles').countDocuments()).toBe(0);
    expect(await off.collection('inspectionrecords').countDocuments()).toBe(0);
    expect(await off.collection('handoverapprovalsnapshots').countDocuments()).toBe(0);
    expect(await off.collection('floorplans').countDocuments()).toBe(0);
    expect(await off.collection('engineeringdocuments').countDocuments()).toBe(0);
    const withRemediation = await off
      .collection('readinessitems')
      .countDocuments({ 'remediationAction.description': { $exists: true, $ne: '' } });
    expect(withRemediation).toBe(0);
  });

  it('flag ON: the rich showcase is planted', async () => {
    const on = db('mnu-demo-on');
    expect(await on.collection('users').countDocuments()).toBe(3);
    expect(await on.collection('handoverplans').countDocuments()).toBe(4);
    expect(await on.collection('handoverpoints').countDocuments()).toBe(17);
    expect(await on.collection('obstacles').countDocuments()).toBe(6);
    expect(await on.collection('inspectionrecords').countDocuments()).toBe(11);
    expect(await on.collection('handoverapprovalsnapshots').countDocuments()).toBe(1);
  });

  it('flag ON: dashboard totals reconcile with the matrix cells (SC-004)', async () => {
    const response = await request(app)
      .get('/api/dashboard/overview')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    const overview = response.body as {
      kpis: { totalPoints: number; passedPoints: number; blockedPoints: number; pendingPoints: number };
      buildingSystemMatrix: {
        buildingCode: string;
        systemCode: string;
        totalCount: number;
        passedCount: number;
      }[];
    };
    expect(overview.kpis.totalPoints).toBe(17);
    expect(overview.kpis.passedPoints).toBe(7);
    expect(overview.kpis.blockedPoints).toBe(3);
    expect(overview.kpis.pendingPoints).toBe(7);
    const cellTotal = overview.buildingSystemMatrix.reduce((sum, cell) => sum + cell.totalCount, 0);
    expect(cellTotal).toBe(overview.kpis.totalPoints);
    const cell = (building: string, system: string) =>
      overview.buildingSystemMatrix.find(
        (entry) => entry.buildingCode === building && entry.systemCode === system,
      );
    expect(cell('G', 'ACS')?.totalCount).toBe(6);
    expect(cell('G', 'CCTV')?.totalCount).toBe(4);
    expect(cell('E', 'ACS')?.totalCount).toBe(4);
    expect(cell('E', 'CCTV')?.totalCount).toBe(3);
    expect(cell('E', 'CCTV')?.passedCount).toBe(3);
  });

  it('flag ON: the daily report for today lists the demo inspections', async () => {
    const response = await request(app)
      .get('/api/reports/daily-handover/data')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    expect(response.body.summary.inspectedCount).toBeGreaterThanOrEqual(5);
    expect(response.body.summary.passedCount).toBeGreaterThanOrEqual(3);
    expect(response.body.summary.blockedCount).toBeGreaterThanOrEqual(2);
  });

  it('flag ON: the certificate renders from the frozen demo snapshot', async () => {
    const on = db('mnu-demo-on');
    const plan = await on.collection('handoverplans').findOne({ approvalStatus: 'approved' });
    expect(plan).not.toBeNull();
    const response = await request(app)
      .get(`/api/reports/final-handover/data?handoverPlanId=${plan?._id.toString()}`)
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    expect(response.body.buildingCode).toBe('E');
    expect(response.body.systemCode).toBe('CCTV');
    expect(response.body.summaryMetrics.totalPoints).toBe(3);
    expect(response.body.summaryMetrics.passedPoints).toBe(3);
    expect(response.body.pointRoster).toHaveLength(3);
  });
});
