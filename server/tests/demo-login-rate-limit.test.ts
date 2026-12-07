// The login rate limiter covers demo-login too: the production limiter
// allows 10 attempts per 15 minutes per IP + identifier bucket, and the
// passwordless endpoint must not become an unthrottled side door.
process.env.ENABLE_DEMO_LOGIN = 'true';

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
  await mongoose.connect(mongoServer.getUri('mnu-demo-login-rate-test'));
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

describe('demo login rate limiting', () => {
  it('throttles after the login bucket is exhausted', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app).post('/api/auth/demo-login').send({ role: 'admin' }).expect(200);
    }
    const throttled = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'admin' })
      .expect(429);
    expect(throttled.body.error.code).toBe('RATE_LIMITED');
  });
});
