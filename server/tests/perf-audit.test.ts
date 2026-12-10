// 2026-12-10 performance audit: behavior-surface additions only —
// obstacle list embeds point code/assignee (so the client no longer
// downloads the whole points list), CORS preflights are cacheable, and
// reference-data lists carry a short private Cache-Control.
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorId: string;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-perf-audit-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const { BuildingModel } = await import('../src/models/building.model.js');
  const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
  const { VendorModel } = await import('../src/models/vendor.model.js');
  const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
  const { ObstacleModel } = await import('../src/models/obstacle.model.js');

  const passwordHash = await bcrypt.hash('Perf@12345', 10);
  const [admin, inspector] = await UserModel.create([
    {
      username: 'perf-admin',
      email: 'perf-admin@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مدير الأداء',
      titleAr: 'مدير النظام',
      role: 'admin',
      isActive: true,
    },
    {
      username: 'perf-inspector',
      email: 'perf-inspector@mansnu.edu.eg',
      passwordHash,
      fullNameAr: 'مهندس الأداء',
      titleAr: 'مهندس فحص',
      role: 'inspector',
      isActive: true,
    },
  ]);
  inspectorId = inspector!._id.toString();

  const building = await BuildingModel.create({ code: 'A', nameAr: 'مبنى أ' });
  const system = await SystemCategoryModel.create({
    code: 'CCTV',
    nameAr: 'كاميرات المراقبة',
    shortToken: 'CCTV',
    domainGroup: 'low_current',
  });
  const vendor = await VendorModel.create({ code: 'TELETECH', name: 'Teletech' });
  const point = await HandoverPointModel.create({
    code: 'HP-A-CCTV',
    buildingId: building._id,
    systemId: system._id,
    titleAr: 'كاميرات المراقبة — مبنى A',
    assignedInspectorId: inspector!._id,
    responsibleVendorId: vendor._id,
    status: 'blocked',
  });
  await ObstacleModel.create({
    code: 'OBS-PERF-1',
    handoverPointId: point._id,
    buildingId: building._id,
    systemId: system._id,
    categoryAr: 'تركيب',
    descriptionAr: 'معوق تجريبي',
    severity: 'medium',
    status: 'open',
    responsibleVendorId: vendor._id,
    reportedById: admin!._id,
    reportedAt: new Date(),
    targetDeadline: new Date(Date.now() + 86_400_000),
  });

  const login = await request(app)
    .post('/api/auth/login')
    .send({ identifier: 'perf-admin', password: 'Perf@12345' })
    .expect(200);
  adminToken = login.body.token as string;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('performance audit surface', () => {
  it('obstacles list embeds point code and assigned inspector', async () => {
    const response = await request(app)
      .get('/api/obstacles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.obstacles).toHaveLength(1);
    expect(response.body.obstacles[0].pointCode).toBe('HP-A-CCTV');
    expect(response.body.obstacles[0].pointAssignedInspectorId).toBe(inspectorId);
  });

  it('CORS preflight is cacheable for a day', async () => {
    const response = await request(app)
      .options('/api/obstacles')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization')
      .expect(204);
    expect(response.headers['access-control-max-age']).toBe('86400');
  });

  it('reference-data lists carry a short private cache header', async () => {
    const response = await request(app)
      .get('/api/buildings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.headers['cache-control']).toBe('private, max-age=30');
  });
});
