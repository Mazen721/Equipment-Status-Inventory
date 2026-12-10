import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let mongoServer: MongoMemoryServer;
let app: Express;
let adminToken: string;
let inspectorToken: string;
let executiveToken: string;
let createdUserId: string;
let createdUserToken: string;
let vendorId: string;

async function login(username: string, password: string): Promise<string> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: username, password })
    .expect(200);
  return response.body.token as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri('mnu-governance-test'));
  const { createApp } = await import('../src/app.js');
  app = createApp();

  const { UserModel } = await import('../src/models/user.model.js');
  const passwordHash = await bcrypt.hash('Governance@123', 10);
  await UserModel.create([
    { username: 'gov-admin', email: 'gov-admin@mansnu.edu.eg', passwordHash, fullNameAr: 'مدير الحوكمة', titleAr: 'مدير النظام', role: 'admin', isActive: true },
    { username: 'gov-inspector', email: 'gov-inspector@mansnu.edu.eg', passwordHash, fullNameAr: 'مهندس الحوكمة', titleAr: 'مهندس فحص', role: 'inspector', isActive: true },
    { username: 'gov-executive', email: 'gov-executive@mansnu.edu.eg', passwordHash, fullNameAr: 'قيادة الحوكمة', titleAr: 'رئيس الجامعة', role: 'executive', isActive: true },
    { username: 'gov-inactive', email: 'gov-inactive@mansnu.edu.eg', passwordHash, fullNameAr: 'حساب موقوف', titleAr: 'مهندس فحص', role: 'inspector', isActive: false },
  ]);
  adminToken = await login('gov-admin', 'Governance@123');
  inspectorToken = await login('gov-inspector', 'Governance@123');
  executiveToken = await login('gov-executive', 'Governance@123');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('internal staff management (T036)', () => {
  it('lists full staff accounts for admin only', async () => {
    const response = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.users).toHaveLength(4);
    expect(response.body.users[0].passwordHash).toBeUndefined();
    await request(app).get('/api/users').set('Authorization', `Bearer ${inspectorToken}`).expect(403);
    await request(app).get('/api/users').set('Authorization', `Bearer ${executiveToken}`).expect(403);
    await request(app).get('/api/users').expect(401);
  });

  it('filters the staff list by role', async () => {
    const response = await request(app)
      .get('/api/users?role=executive')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(response.body.users).toHaveLength(1);
    expect(response.body.users[0].username).toBe('gov-executive');
  });

  it('exposes only id, name, and role in the assignment directory', async () => {
    const response = await request(app)
      .get('/api/users/directory')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    // The deactivated account is not assignable, so it never appears.
    expect(response.body.directory).toHaveLength(3);
    for (const item of response.body.directory) {
      expect(Object.keys(item).sort()).toEqual(['fullNameAr', 'id', 'role']);
    }
  });

  it('creates a staff account with a forced first-login password change', async () => {
    const response = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'new.inspector@mansnu.edu.eg',
        username: 'new.inspector',
        password: 'Temporary@123',
        fullNameAr: 'مهندس جديد',
        titleAr: 'مهندس فحص واستلام',
        role: 'inspector',
      })
      .expect(201);
    createdUserId = response.body.user.id as string;
    expect(response.body.user.mustChangePassword).toBe(true);
    expect(response.body.user.passwordHash).toBeUndefined();

    createdUserToken = await login('new.inspector', 'Temporary@123');
    const blocked = await request(app)
      .get('/api/users/directory')
      .set('Authorization', `Bearer ${createdUserToken}`)
      .expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('rejects duplicate identities and non-admin creation', async () => {
    const duplicate = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'new.inspector@mansnu.edu.eg',
        username: 'another.name',
        password: 'Temporary@123',
        fullNameAr: 'مكرر',
        titleAr: '',
        role: 'inspector',
      })
      .expect(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        email: 'sneaky@mansnu.edu.eg',
        username: 'sneaky',
        password: 'Temporary@123',
        fullNameAr: 'متسلل',
        titleAr: '',
        role: 'admin',
      })
      .expect(403);
  });

  it('updates role and activation with an audit trail, revoking access on deactivation', async () => {
    const response = await request(app)
      .patch(`/api/users/${createdUserId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'executive', isActive: false })
      .expect(200);
    expect(response.body.user.role).toBe('executive');
    expect(response.body.user.isActive).toBe(false);

    // isActive is re-checked on every request, so the existing token dies.
    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${createdUserToken}`)
      .expect(401);

    const audit = await request(app)
      .get(`/api/audit?entityType=user&entityId=${createdUserId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const actions = audit.body.entries.map((entry: { actionAr: string }) => entry.actionAr);
    expect(actions).toContain('إنشاء حساب مستخدم داخلي');
    expect(actions).toContain('تعديل حساب مستخدم داخلي');
    const update = audit.body.entries.find(
      (entry: { actionAr: string }) => entry.actionAr === 'تعديل حساب مستخدم داخلي',
    );
    expect(update.previousState.role).toBe('inspector');
    expect(update.newState.role).toBe('executive');
    expect(update.newState.passwordHash).toBeUndefined();
  });

  it('refuses admin self-deactivation and demoting the last active admin (R2-006)', async () => {
    const { UserModel } = await import('../src/models/user.model.js');
    const admin = await UserModel.findOne({ username: 'gov-admin' });
    if (admin == null) throw new Error('admin fixture missing');

    const selfDeactivate = await request(app)
      .patch(`/api/users/${admin._id.toString()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(403);
    expect(selfDeactivate.body.error.code).toBe('FORBIDDEN');

    // The same admin is the only active admin, so demoting them must be
    // rejected before the audit write (409 CONFLICT).
    const demote = await request(app)
      .patch(`/api/users/${admin._id.toString()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'inspector' })
      .expect(409);
    expect(demote.body.error.code).toBe('CONFLICT');

    const unchanged = await UserModel.findById(admin._id).lean();
    expect(unchanged?.role).toBe('admin');
    expect(unchanged?.isActive).toBe(true);
  });

  it('returns 404 for an unknown user id', async () => {
    await request(app)
      .patch(`/api/users/${new mongoose.Types.ObjectId().toString()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(404);
  });
});

describe('contractors & suppliers directory (T037)', () => {
  beforeAll(async () => {
    const { VendorModel } = await import('../src/models/vendor.model.js');
    const { BuildingModel } = await import('../src/models/building.model.js');
    const { SystemCategoryModel } = await import('../src/models/system-category.model.js');
    const { EquipmentItemModel } = await import('../src/models/equipment-item.model.js');
    const { HandoverPointModel } = await import('../src/models/handover-point.model.js');
    const { ObstacleModel } = await import('../src/models/obstacle.model.js');
    const { UserModel } = await import('../src/models/user.model.js');

    const vendor = await VendorModel.create({
      code: 'TELETECH',
      name: 'Teletech',
      assignedSystemCodes: ['CCTV', 'ACS'],
      contactEngineerName: 'مهندس المقاول',
      phone: '01000000000',
      email: 'projects@teletech.example',
      isActive: true,
    });
    vendorId = vendor._id.toString();
    const building = await BuildingModel.create({ code: 'G', nameAr: 'مبنى G', nameEn: 'Building G', facultyAr: 'كلية الطب البشري', sortOrder: 7 });
    const system = await SystemCategoryModel.create({
      code: 'ACS', nameAr: 'التحكم في الدخول', shortToken: 'ACS', domainGroup: 'low_current', showInProgressMatrix: true,
    });
    const reporter = await UserModel.findOne({ username: 'gov-inspector' });
    await EquipmentItemModel.create([
      {
        seedKey: 'vendor-eq-1', itemCode: 'EQ-V-1', mohesrCategory: 'av_security',
        buildingId: building._id, systemId: system._id, description: 'قارئ بطاقات',
        quantity: 58, status: 'delivered_not_approved', responsibleVendorId: vendor._id,
      },
      {
        seedKey: 'vendor-eq-2', itemCode: 'EQ-V-2', mohesrCategory: 'av_security',
        buildingId: building._id, systemId: system._id, description: 'قفل مغناطيسي مؤرشف',
        quantity: 74, status: 'delivered_not_approved', responsibleVendorId: vendor._id, isArchived: true,
      },
    ]);
    const point = await HandoverPointModel.create({
      code: 'HP-V-1', buildingId: building._id, systemId: system._id,
      titleAr: 'نقطة تحكم بالدخول', descriptionAr: '', status: 'blocked',
      responsibleVendorId: vendor._id,
    });
    const dayMs = 86_400_000;
    await ObstacleModel.create([
      {
        code: 'OBS-V-1', handoverPointId: point._id, buildingId: building._id, systemId: system._id,
        categoryAr: 'أبواب إلكترونية', descriptionAr: 'باب غير مفعل', severity: 'high', status: 'open',
        responsibleVendorId: vendor._id, reportedById: reporter!._id,
        reportedAt: new Date(Date.now() - 10 * dayMs), targetDeadline: new Date(Date.now() - dayMs),
      },
      {
        code: 'OBS-V-2', handoverPointId: point._id, buildingId: building._id, systemId: system._id,
        categoryAr: 'أبواب إلكترونية', descriptionAr: 'باب تم إصلاحه', severity: 'low', status: 'closed',
        responsibleVendorId: vendor._id, reportedById: reporter!._id,
        reportedAt: new Date(Date.now() - 20 * dayMs), targetDeadline: new Date(Date.now() - 5 * dayMs),
        closedAt: new Date(Date.now() - 6 * dayMs),
      },
    ]);
  });

  it('lists vendors with linked counts for every role', async () => {
    const response = await request(app)
      .get('/api/vendors')
      .set('Authorization', `Bearer ${executiveToken}`)
      .expect(200);
    const teletech = response.body.vendors.find(
      (vendor: { code: string }) => vendor.code === 'TELETECH',
    );
    // The archived equipment row is excluded from the linked count.
    expect(teletech).toMatchObject({
      equipmentCount: 1,
      handoverPointCount: 1,
      openObstacleCount: 1,
      closedObstacleCount: 1,
    });
  });

  it('returns vendor detail with linked records split by obstacle state', async () => {
    const response = await request(app)
      .get(`/api/vendors/${vendorId}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .expect(200);
    const detail = response.body.vendor;
    expect(detail.equipment).toHaveLength(1);
    expect(detail.equipment[0].itemCode).toBe('EQ-V-1');
    expect(detail.handoverPoints).toHaveLength(1);
    expect(detail.openObstacles).toHaveLength(1);
    expect(detail.openObstacles[0].code).toBe('OBS-V-1');
    expect(detail.openObstacles[0].isOverdue).toBe(true);
    expect(detail.closedObstacles).toHaveLength(1);
    expect(detail.closedObstacles[0].code).toBe('OBS-V-2');
  });

  it('returns 404 for an unknown vendor id', async () => {
    await request(app)
      .get(`/api/vendors/${new mongoose.Types.ObjectId().toString()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('creates and updates vendors for admin only, stamping userModifiedAt on edit', async () => {
    const created = await request(app)
      .post('/api/vendors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'ORANGE', name: 'Orange', assignedSystemCodes: ['WIFI'] })
      .expect(201);
    const { VendorModel } = await import('../src/models/vendor.model.js');
    const storedVendor = await VendorModel.findById(created.body.vendor.id).lean();
    expect(storedVendor?.userModifiedAt ?? null).toBeNull();

    await request(app)
      .post('/api/vendors')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'ORANGE', name: 'Orange Again' })
      .expect(409);
    await request(app)
      .post('/api/vendors')
      .set('Authorization', `Bearer ${executiveToken}`)
      .send({ code: 'WE', name: 'WE' })
      .expect(403);

    const updated = await request(app)
      .patch(`/api/vendors/${created.body.vendor.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ phone: '01011111111', contactEngineerName: 'مهندس أورانج' })
      .expect(200);
    expect(updated.body.vendor.phone).toBe('01011111111');
    const { VendorModel: VendorModelAfter } = await import('../src/models/vendor.model.js');
    const storedVendorAfter = await VendorModelAfter.findById(created.body.vendor.id).lean();
    expect(storedVendorAfter?.userModifiedAt).not.toBeNull();

    await request(app)
      .patch(`/api/vendors/${created.body.vendor.id}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ phone: '01022222222' })
      .expect(403);
  });
});
