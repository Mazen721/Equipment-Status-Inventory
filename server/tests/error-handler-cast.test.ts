import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// BUG-007: Mongoose throws CastError before any query runs when a `:id`
// parameter is not a valid ObjectId. The API contract says that is a missing
// resource (404 NOT_FOUND, Arabic envelope), never an internal 500.

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;

async function login(username: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password: 'Cast@12345' })
    .expect(200);
  return response.body.token as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-cast-error-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const passwordHash = await bcrypt.hash('Cast@12345', 10);
  await UserModel.create([
    {
      username: 'cast-admin',
      email: 'cast-admin@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مدير الاختبار',
      titleAr: 'مدير النظام',
      role: 'admin',
      isActive: true,
    },
    {
      username: 'cast-inspector',
      email: 'cast-inspector@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مهندس الاختبار',
      titleAr: 'مهندس فحص',
      role: 'inspector',
      isActive: true,
    },
  ]);
  adminToken = await login('cast-admin');
  inspectorToken = await login('cast-inspector');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

interface BadIdCase {
  label: string;
  method: 'get' | 'patch' | 'post';
  path: string;
  token: () => string;
  body?: Record<string, unknown>;
}

const CASES: BadIdCase[] = [
  { label: 'handover point detail', method: 'get', path: '/api/handover-points/bad-id', token: () => adminToken },
  { label: 'handover point archive', method: 'patch', path: '/api/handover-points/bad-id/archive', token: () => adminToken, body: { isArchived: true } },
  { label: 'vendor detail', method: 'get', path: '/api/vendors/bad-id', token: () => adminToken },
  { label: 'vendor patch', method: 'patch', path: '/api/vendors/bad-id', token: () => adminToken, body: { isActive: false } },
  { label: 'space detail', method: 'get', path: '/api/spaces/bad-id', token: () => adminToken },
  { label: 'space patch', method: 'patch', path: '/api/spaces/bad-id', token: () => adminToken, body: { nameAr: 'فراغ' } },
  { label: 'building floors', method: 'get', path: '/api/buildings/bad-id/floors', token: () => adminToken },
  { label: 'building patch', method: 'patch', path: '/api/buildings/bad-id', token: () => adminToken, body: { nameAr: 'مبنى' } },
  { label: 'user patch', method: 'patch', path: '/api/users/bad-id', token: () => adminToken, body: { isActive: false } },
  { label: 'system patch', method: 'patch', path: '/api/systems/bad-id', token: () => adminToken, body: { nameAr: 'نظام' } },
  { label: 'equipment patch', method: 'patch', path: '/api/equipment/bad-id', token: () => adminToken, body: { quantity: 2 } },
  {
    label: 'obstacle retest',
    method: 'post',
    path: '/api/obstacles/bad-id/retest',
    token: () => inspectorToken,
    body: {
      clientOperationId: randomUUID(),
      baseRevision: 1,
      result: 'passed',
      resolutionNotes: 'تم الإصلاح',
      clientPhotoIds: [],
    },
  },
  { label: 'notification read', method: 'patch', path: '/api/notifications/bad-id/read', token: () => adminToken },
];

describe('malformed ObjectId routing (BUG-007)', () => {
  it.each(CASES)('maps $label to 404 NOT_FOUND', async ({ method, path, token, body }) => {
    const call =
      method === 'get'
        ? request(app).get(path)
        : method === 'patch'
          ? request(app).patch(path)
          : request(app).post(path);
    const withAuth = call.set('Authorization', `Bearer ${token()}`);
    const response = await (body != null ? withAuth.send(body) : withAuth).expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.details).toEqual([]);
    expect(response.body.error.messageAr).toContain('غير موجود');
  });
});
