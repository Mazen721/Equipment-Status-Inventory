// Demo login disabled (the production default): the endpoint must behave
// like an unknown route even when a demo account exists in the database.
process.env.ENABLE_DEMO_LOGIN = 'false';

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongoServer: MongoMemoryServer;
let app: Express;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-demo-login-disabled-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();
  const { UserModel } = await import('../src/models/user.model.js');
  await UserModel.create({
    username: 'admin',
    email: 'admin@mansnu.edu.eg',
    passwordHash: await bcrypt.hash('Mnu@Demo2026', 10),
    fullNameAr: 'مدير النظام',
    titleAr: 'حساب تجريبي',
    role: 'admin',
    isActive: true,
    mustChangePassword: true,
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('demo login (ENABLE_DEMO_LOGIN=false)', () => {
  it('does not advertise the flag on the health surface', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body.demoLoginEnabled).toBe(false);
  });

  it('answers 404 for every role even though the demo account exists', async () => {
    for (const role of ['admin', 'inspector', 'executive'] as const) {
      const response = await request(app)
        .post('/api/auth/demo-login')
        .send({ role })
        .expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });
});
