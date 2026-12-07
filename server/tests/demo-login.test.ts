// Demo login (showcase): ENABLE_DEMO_LOGIN=true must be in the environment
// BEFORE the server modules load, because config/env parses process.env at
// import time. Server code is therefore imported dynamically in beforeAll.
process.env.ENABLE_DEMO_LOGIN = 'true';

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongoServer: MongoMemoryServer;
let app: Express;

const DEMO_PASSWORD = 'Mnu@Demo2026';

async function createDemoUser(role: 'admin' | 'inspector' | 'executive'): Promise<void> {
  const { UserModel } = await import('../src/models/user.model.js');
  await UserModel.create({
    username: role,
    email: `${role}@mansnu.edu.eg`,
    passwordHash: await bcrypt.hash(DEMO_PASSWORD, 10),
    fullNameAr: `حساب تجريبي ${role}`,
    titleAr: 'حساب عرض تجريبي',
    role,
    isActive: true,
    // Seeded demo accounts are born with the forced-change flag; the whole
    // point of this suite is that the demo session must not trip it.
    mustChangePassword: true,
  });
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-demo-login-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await createDemoUser('admin');
  await createDemoUser('inspector');
  // The executive demo account is created mid-suite to prove the missing
  // account path answers a clean Arabic 404 first.
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('demo login (ENABLE_DEMO_LOGIN=true)', () => {
  it('advertises the flag on the public health surface', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body.demoLoginEnabled).toBe(true);
  });

  it('answers a clean Arabic 404 when the role has no demo account', async () => {
    const response = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'executive' })
      .expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.messageAr).toContain('غير متاح');
  });

  it('rejects an invalid role with a validation error', async () => {
    const response = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'superadmin' })
      .expect(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('signs the admin in without a password and without the forced-change gate', async () => {
    const response = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'admin' })
      .expect(200);
    expect(response.body.user.role).toBe('admin');
    expect(response.body.user.mustChangePassword).toBe(false);
    const token = response.body.token as string;

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(me.body.user.role).toBe('admin');
    expect(me.body.user.mustChangePassword).toBe(false);

    // A data route that a mustChangePassword account would be blocked from.
    await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const audit = await mongoose.connection
      .collection('auditentries')
      .findOne({ entityType: 'auth', actionAr: 'تسجيل الدخول التجريبي' });
    expect(audit).not.toBeNull();
  });

  it('gives the inspector a working session for his own points', async () => {
    const response = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'inspector' })
      .expect(200);
    expect(response.body.user.role).toBe('inspector');
    await request(app)
      .get('/api/handover-points?mine=true')
      .set('Authorization', `Bearer ${response.body.token as string}`)
      .expect(200);
  });

  it('gives the executive a working session once his demo account exists', async () => {
    await createDemoUser('executive');
    const response = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'executive' })
      .expect(200);
    expect(response.body.user.role).toBe('executive');
    await request(app)
      .get('/api/dashboard/overview')
      .set('Authorization', `Bearer ${response.body.token as string}`)
      .expect(200);
  });

  it('leaves password login behaviour untouched for the same account', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: DEMO_PASSWORD })
      .expect(200);
    expect(login.body.user.mustChangePassword).toBe(true);
    const blocked = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${login.body.token as string}`)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });
});
