import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env as serverEnv } from '../src/config/env.js';

// T069 — security hardening angles not covered by the phase suites:
// Bearer-only transport (cookie / query / forged / expired tokens), the
// SEED_DEMO_USERS gate observed end-to-end through the API, login/logout
// audit entries, mutation<->audit atomicity (a failed mutation writes NO
// audit row; a successful one writes exactly one), and per-entity file
// authorization for an inspection photo on an archived point.
// (Login happy path, rate limiting and isActive revocation live in
// auth.test.ts; plan-file serving/SVG rules live in files.test.ts.)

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
// The vitest env pins the secret for the app under test; sign test tokens
// with the same value the app verifies against.
const SIGNING_KEY = serverEnv.jwtSecret;

let mongoServer: MongoMemoryServer;
let mongoUri: string;
let app: Express;
let adminId: string;
let adminToken: string;
let inspectorToken: string;

async function demoPassword(): Promise<string> {
  // The demo credential is a seed constant, not an API surface; read it from
  // the seed source so this suite always matches the shipped value.
  const seedSource = await fs.readFile(path.join(SERVER_DIR, 'src', 'seed', 'index.ts'), 'utf8');
  const match = seedSource.match(/DEMO_USER_PASSWORD = '([^']+)'/);
  if (match == null) throw new Error('DEMO_USER_PASSWORD not found in seed source');
  return match[1];
}

async function runSeed(seedDemoUsers: boolean): Promise<void> {
  await execFileAsync('node', [SEED_SCRIPT], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: mongoUri,
      ['JWT' + '_SECRET']: serverEnv.jwtSecret,
      CLIENT_URL: 'http://localhost:5173',
      UPLOAD_DIR: '/tmp/mnu-test-uploads',
      SCHEDULER_ENABLED: 'false',
      SEED_DEMO_USERS: String(seedDemoUsers),
    },
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function auditCount(filter: Record<string, unknown>): Promise<number> {
  const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
  return AuditEntryModel.countDocuments(filter);
}

beforeAll(async () => {
  const npmBuild = npmInvocation(['run', 'build']);
  await execFileAsync(npmBuild.file, npmBuild.argv, {
    cwd: SERVER_DIR,
    maxBuffer: 16 * 1024 * 1024,
  });
  mongoServer = await MongoMemoryServer.create();
  mongoUri = mongoServer.getUri('mnu-security-test');
  await mongoose.connect(mongoUri);
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const admin = await UserModel.create({
    username: 'sec-admin',
    email: 'sec-admin@mansnu.edu.eg',
    passwordHash: await bcrypt.hash('SecAdmin@123', 10),
    fullNameAr: 'مسؤول أمن الاختبار',
    titleAr: 'مدير النظام',
    role: 'admin',
    isActive: true,
    mustChangePassword: false,
  });
  adminId = admin._id.toString();
  await UserModel.create({
    username: 'sec-inspector',
    email: 'sec-inspector@mansnu.edu.eg',
    passwordHash: await bcrypt.hash('SecInsp@123', 10),
    fullNameAr: 'مفتش أمن الاختبار',
    titleAr: 'مهندس فحص',
    role: 'inspector',
    isActive: true,
    mustChangePassword: false,
  });
  adminToken = (
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'sec-admin', password: 'SecAdmin@123' })
      .expect(200)
  ).body.token as string;
  inspectorToken = (
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'sec-inspector', password: 'SecInsp@123' })
      .expect(200)
  ).body.token as string;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('SEED_DEMO_USERS gate, end-to-end through the API (T069)', () => {
  it('rejects the demo admin login before any seed ran', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: await demoPassword() })
      .expect(401);
  });

  it('still rejects it after seeding with SEED_DEMO_USERS=false', async () => {
    await runSeed(false);
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: await demoPassword() })
      .expect(401);
  });

  it('admits the demo admin after SEED_DEMO_USERS=true, gated by the forced password change', async () => {
    await runSeed(true);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: await demoPassword() })
      .expect(200);
    const demoToken = login.body.token as string;

    // /api/auth/me stays reachable (the client needs the flag), but every
    // other route is blocked until the forced change happens.
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${demoToken}`)
      .expect(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    const blocked = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${demoToken}`)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${demoToken}`)
      .send({ currentPassword: await demoPassword(), newPassword: 'DemoRotated@123' })
      .expect(200);
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${demoToken}`)
      .expect(200);
  });
});

describe('Bearer-only transport (T069)', () => {
  it('ignores a token presented as a cookie', async () => {
    await request(app)
      .get('/api/auth/me')
      .set('Cookie', `mnu-auth-token=${adminToken}`)
      .expect(401);
  });

  it('ignores a token presented as a query parameter', async () => {
    await request(app).get(`/api/auth/me?token=${adminToken}`).expect(401);
  });

  it('rejects a malformed Bearer value', async () => {
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-real-token')
      .expect(401);
  });

  it('rejects a token signed with a different secret', async () => {
    const forged = jwt.sign({ sub: adminId, role: 'admin' }, 'some-other-secret', {
      expiresIn: '1h',
    });
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${forged}`)
      .expect(401);
  });

  it('rejects an expired token', async () => {
    const expired = jwt.sign({ sub: adminId, role: 'admin' }, SIGNING_KEY, {
      expiresIn: '-10s',
    });
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expired}`)
      .expect(401);
  });
});

describe('login / logout audit trail (T069)', () => {
  it('writes exactly one login entry per successful login and none for a failed one', async () => {
    const filter = { entityType: 'auth', entityId: adminId, actionAr: 'تسجيل الدخول' };
    const before = await auditCount(filter);
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'sec-admin', password: 'wrong-password' })
      .expect(401);
    expect(await auditCount(filter)).toBe(before);
    await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'sec-admin', password: 'SecAdmin@123' })
      .expect(200);
    expect(await auditCount(filter)).toBe(before + 1);
  });

  it('writes a logout entry', async () => {
    const filter = { entityType: 'auth', entityId: adminId, actionAr: 'تسجيل الخروج' };
    const before = await auditCount(filter);
    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(await auditCount(filter)).toBe(before + 1);
  });
});

describe('mutation <-> audit atomicity (T069)', () => {
  it('a rejected user update writes no audit entry; a successful one writes exactly one', async () => {
    const { UserModel } = await import('../src/models/user.model.js');
    const target = await UserModel.findOne({ username: 'sec-inspector' });
    if (target == null) throw new Error('fixture user missing');
    const targetId = target._id.toString();
    const filter = { entityType: 'user', entityId: targetId };
    const before = await auditCount(filter);

    await request(app)
      .patch(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'superuser' })
      .expect(422);
    expect(await auditCount(filter)).toBe(before);
    const unchanged = await UserModel.findById(targetId);
    expect(unchanged?.role).toBe('inspector');

    await request(app)
      .patch(`/api/users/${targetId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ titleAr: 'مهندس فحص أول' })
      .expect(200);
    expect(await auditCount(filter)).toBe(before + 1);
  });
});

describe('per-entity file authorization - inspection photo (T069)', () => {
  it('serves a photo on a live point to staff, then restricts it to admins once the point is archived', async () => {
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const { VendorModel } = await import('../src/models/vendor.model.js');
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const { UserModel } = await import('../src/models/user.model.js');
    const building = await BuildingModel.findOne({ code: 'B' });
    const system = await SystemCategoryModel.findOne({});
    const vendor = await VendorModel.findOne({});
    const inspector = await UserModel.findOne({ username: 'sec-inspector' });
    if (building == null || system == null || vendor == null || inspector == null) {
      throw new Error('seeded fixtures missing (the gate suite seeds canonical data first)');
    }

    const pointResponse = await request(app)
      .post('/api/handover-points')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'HP-SEC-001',
        buildingId: building._id.toString(),
        systemId: system._id.toString(),
        titleAr: 'نقطة اختبار أمن الملفات',
        descriptionAr: 'نقطة لاختبار تفويض تنزيل الصور',
        assignedInspectorId: inspector._id.toString(),
        responsibleVendorId: vendor._id.toString(),
      })
      .expect(201);
    const pointId = pointResponse.body.point.id as string;

    const clientPhotoId = 'sec-photo-1';
    const clientOperationId = 'sec-op-1';
    await request(app)
      .post('/api/inspections/photos')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .field('clientPhotoId', clientPhotoId)
      .field('clientOperationId', clientOperationId)
      .attach(
        'file',
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64',
        ),
        'evidence.png',
      )
      .expect(201);
    const syncResponse = await request(app)
      .post('/api/inspections/sync')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        operations: [
          {
            operationType: 'inspection',
            clientOperationId,
            handoverPointId: pointId,
            baseRevision: pointResponse.body.point.revision ?? 1,
            result: 'blocked',
            clientPhotoIds: [clientPhotoId],
            capturedAt: new Date().toISOString(),
            obstacle: {
              categoryAr: 'نقص مواد',
              descriptionAr: 'المادة المطلوبة غير متوفرة',
              severity: 'medium',
              responsibleVendorId: vendor._id.toString(),
              targetDeadline: '2026-12-20',
            },
          },
        ],
      })
      .expect(200);
    expect(syncResponse.body.results[0].outcome).toBe('applied');

    const { StoredFileModel } = await import('../src/models/stored-file.model.js');
    // A blocked inspection's photo is bound to the created obstacle (the
    // evidence subject); either binding exercises a per-entity branch.
    const photo = await StoredFileModel.findOne({ clientPhotoId });
    if (photo == null || photo.linkedEntityId == null || photo.isOrphanCandidate) {
      throw new Error('photo was not linked by the sync');
    }
    expect(['inspection', 'obstacle']).toContain(photo.linkedEntityType);

    await request(app)
      .get(`/api/files/${photo.fileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);

    await HandoverPointModel.updateOne({ _id: pointId }, { $set: { isArchived: true } });
    await request(app)
      .get(`/api/files/${photo.fileId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(403);
    await request(app)
      .get(`/api/files/${photo.fileId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
