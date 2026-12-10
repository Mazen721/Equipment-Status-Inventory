import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let freshToken: string;

async function createUser(spec: {
  username: string;
  password: string;
  role: 'admin' | 'inspector' | 'executive';
  mustChangePassword?: boolean;
}): Promise<void> {
  const { UserModel } = await import('../src/models/user.model.js');
  await UserModel.create({
    username: spec.username,
    email: `${spec.username}@mansnu.edu.eg`,
    passwordHash: await bcrypt.hash(spec.password, 10),
    fullNameAr: `مستخدم ${spec.username}`,
    titleAr: 'عضو فريق',
    role: spec.role,
    isActive: true,
    mustChangePassword: spec.mustChangePassword ?? false,
  });
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-auth-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await createUser({ username: 'admin1', password: 'Admin@12345', role: 'admin' });
  await createUser({ username: 'fresh1', password: 'Fresh@12345', role: 'inspector', mustChangePassword: true });
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('auth (T016/T023)', () => {
  it('logs in with username and returns a token + safe user payload', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin1', password: 'Admin@12345' })
      .expect(200);
    expect(typeof response.body.token).toBe('string');
    expect(response.body.user.username).toBe('admin1');
    expect(response.body.user.passwordHash).toBeUndefined();
    adminToken = response.body.token as string;
  });

  it('rejects a wrong password with the generic Arabic message', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'admin1', password: 'wrong-password' })
      .expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.body.error.messageAr).toContain('غير صحيحة');
  });

  it('requires a Bearer token for protected routes', async () => {
    await request(app).get('/api/auth/me').expect(401);
    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.user.username).toBe('admin1');
    expect(typeof response.body.unreadNotifications).toBe('number');
  });

  it('blocks a mustChangePassword user from everything except password change', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'fresh1', password: 'Fresh@12345' })
      .expect(200);
    freshToken = login.body.token as string;
    const blocked = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${freshToken}`)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const { AuditEntryModel } = await import('../src/models/audit-entry.model.js');
    const auditCountBefore = await AuditEntryModel.countDocuments({
      entityType: 'auth',
      actionAr: 'تغيير كلمة المرور',
    });
    await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({ currentPassword: 'Fresh@12345', newPassword: 'Fresh@67890' })
      .expect(200);
    // R2-019: the password write and its audit entry go through runAudited.
    expect(
      await AuditEntryModel.countDocuments({
        entityType: 'auth',
        actionAr: 'تغيير كلمة المرور',
      }),
    ).toBe(auditCountBefore + 1);
    await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${freshToken}`)
      .expect(200);
  });

  it('rejects a deactivated user even with a previously valid token', async () => {
    const { UserModel } = await import('../src/models/user.model.js');
    await UserModel.updateOne({ username: 'admin1' }, { isActive: false });
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(401);
    await UserModel.updateOne({ username: 'admin1' }, { isActive: true });
  });

  it('rate-limits repeated failed logins for the same identifier', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app)
        .post('/api/auth/login')
        .send({ identifier: 'ratelimited-user', password: 'nope-nope' })
        .expect(401);
    }
    const limited = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'ratelimited-user', password: 'nope-nope' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
