import { promises as fs } from 'node:fs';
import { Router } from 'express';
import mongoose from 'mongoose';
import {
  createCustomMarkerSchema,
  updatePlanMarkersSchema,
  type FloorPlanDetail,
  type FloorPlanView,
  type PlanMarker,
  type PlanMarkerUpdate,
} from 'shared';
import { ulid } from 'ulid';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import {
  handleDocumentUpload,
  persistUploadedFile,
  removePersistedFile,
  resolveStoredFilePath,
  type PersistUploadedFileInput,
} from '../middleware/upload.js';
import { BuildingModel } from '../models/building.model.js';
import { EquipmentItemModel } from '../models/equipment-item.model.js';
import { FloorModel } from '../models/floor.model.js';
import {
  FloorPlanModel,
  type FloorPlanDocument,
} from '../models/floor-plan.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { ObstacleModel, ACTIVE_OBSTACLE_STATUSES } from '../models/obstacle.model.js';
import { SpaceModel } from '../models/space.model.js';
import { StoredFileModel, type StoredFileDocument } from '../models/stored-file.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';
import { assertPointUnlocked } from '../services/handover-dto.js';
import { inspectPlanFile } from '../services/plan-file-inspection.js';

export const floorPlansRouter = Router();

const PLAN_MIME_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
];

const planFormSchema = z.object({
  scope: z.enum(['campus', 'floor']),
  titleAr: z.string().trim().min(1),
  buildingId: z.string().trim().optional(),
  floorId: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

const planListQuerySchema = z.object({
  buildingId: z.string().trim().optional(),
  floorId: z.string().trim().optional(),
});

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

interface StoredFileInfo {
  originalName: string;
  sizeBytes: number;
}

async function loadFileInfo(fileIds: string[]): Promise<Map<string, StoredFileInfo>> {
  if (fileIds.length === 0) return new Map();
  const files = await StoredFileModel.find({ fileId: { $in: fileIds } })
    .select('fileId originalName sizeBytes')
    .lean();
  return new Map(files.map((file) => [file.fileId, file]));
}

export function customMarkerRef(marker: { markerId?: string }, index: number): string {
  return marker.markerId ?? `custom-${index}`;
}

function toFloorPlanView(plan: FloorPlanDocument, fileInfo: Map<string, StoredFileInfo>): FloorPlanView {
  return {
    id: plan._id.toString(),
    scope: plan.scope,
    buildingId: plan.buildingId?.toString(),
    floorId: plan.floorId?.toString(),
    titleAr: plan.titleAr,
    currentVersion: plan.currentVersion,
    fileId: plan.fileId,
    fileKind: plan.fileKind,
    pageCount: plan.pageCount,
    pageDimensions: plan.pageDimensions.map((page) => ({
      pageNumber: page.pageNumber,
      widthPx: page.widthPx,
      heightPx: page.heightPx,
      rotationDeg: page.rotationDeg,
    })),
    versions: plan.versions.map((version) => ({
      version: version.version,
      fileId: version.fileId,
      originalName: fileInfo.get(version.fileId)?.originalName ?? version.fileId,
      sizeBytes: fileInfo.get(version.fileId)?.sizeBytes ?? 0,
      uploadedById: version.uploadedById.toString(),
      uploadedAt: version.uploadedAt,
      notes: version.notes,
    })),
    customMarkers: plan.customMarkers.map((marker, index) => ({
      markerId: customMarkerRef(marker, index),
      labelAr: marker.labelAr ?? '',
      pageNumber: marker.pageNumber,
      xPercent: marker.xPercent,
      yPercent: marker.yPercent,
    })),
    seededFromSource: plan.seededFromSource,
    userModifiedAt: plan.userModifiedAt,
  };
}

async function toFloorPlanDetail(plan: FloorPlanDocument): Promise<FloorPlanDetail> {
  const fileInfo = await loadFileInfo(plan.versions.map((version) => version.fileId));
  return { ...toFloorPlanView(plan, fileInfo), markers: await loadPlanMarkers(plan) };
}

// Markers live on the linked entities (research §6), so a plan revision
// that only swaps the file preserves every pin by construction.
async function loadPlanMarkers(plan: FloorPlanDocument): Promise<PlanMarker[]> {
  const [spaces, equipment, points] = await Promise.all([
    SpaceModel.find({ 'mapPosition.floorPlanId': plan._id, isArchived: false }).lean(),
    EquipmentItemModel.find({ 'mapPosition.floorPlanId': plan._id, isArchived: false }).lean(),
    HandoverPointModel.find({ 'mapMarker.floorPlanId': plan._id, isArchived: false }).lean(),
  ]);

  const obstacleCountByPointId = new Map<string, number>();
  if (points.length > 0) {
    const grouped = await ObstacleModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      {
        $match: {
          handoverPointId: { $in: points.map((point) => point._id) },
          status: { $in: [...ACTIVE_OBSTACLE_STATUSES] },
        },
      },
      { $group: { _id: '$handoverPointId', count: { $sum: 1 } } },
    ]);
    for (const row of grouped) obstacleCountByPointId.set(row._id.toString(), row.count);
  }

  const systemIds = [
    ...points.map((point) => point.systemId),
    ...equipment.map((item) => item.systemId),
  ];
  const systems =
    systemIds.length > 0
      ? await SystemCategoryModel.find({ _id: { $in: systemIds } }).select('shortToken').lean()
      : [];
  const tokenBySystemId = new Map(systems.map((system) => [system._id.toString(), system.shortToken]));

  const markers: PlanMarker[] = [];
  for (const space of spaces) {
    if (space.mapPosition == null) continue;
    markers.push({
      kind: 'space',
      id: space._id.toString(),
      code: space.code,
      nameAr: space.nameAr,
      spaceType: space.spaceType,
      pageNumber: space.mapPosition.pageNumber ?? 1,
      xPercent: space.mapPosition.xPercent ?? 0,
      yPercent: space.mapPosition.yPercent ?? 0,
    });
  }
  for (const item of equipment) {
    if (item.mapPosition == null) continue;
    markers.push({
      kind: 'equipment',
      id: item._id.toString(),
      itemCode: item.itemCode,
      description: item.description,
      status: item.status,
      systemId: item.systemId.toString(),
      systemShortToken: tokenBySystemId.get(item.systemId.toString()) ?? '',
      pageNumber: item.mapPosition.pageNumber ?? 1,
      xPercent: item.mapPosition.xPercent ?? 0,
      yPercent: item.mapPosition.yPercent ?? 0,
    });
  }
  for (const point of points) {
    if (point.mapMarker == null) continue;
    markers.push({
      kind: 'handover_point',
      id: point._id.toString(),
      code: point.code,
      titleAr: point.titleAr,
      status: point.status,
      systemId: point.systemId.toString(),
      systemShortToken: tokenBySystemId.get(point.systemId.toString()) ?? '',
      activeObstacleCount: obstacleCountByPointId.get(point._id.toString()) ?? 0,
      pageNumber: point.mapMarker.pageNumber ?? 1,
      xPercent: point.mapMarker.xPercent ?? 0,
      yPercent: point.mapMarker.yPercent ?? 0,
    });
  }
  plan.customMarkers.forEach((marker, index) => {
    markers.push({
      kind: 'custom',
      markerId: customMarkerRef(marker, index),
      labelAr: marker.labelAr ?? '',
      pageNumber: marker.pageNumber,
      xPercent: marker.xPercent,
      yPercent: marker.yPercent,
    });
  });
  return markers;
}

async function findPlanOr404(
  id: string,
): Promise<mongoose.HydratedDocument<FloorPlanDocument>> {
  if (!mongoose.isValidObjectId(id)) throw notFoundError('المخطط المطلوب غير موجود');
  const plan = await FloorPlanModel.findById(id);
  if (plan == null) throw notFoundError('المخطط المطلوب غير موجود');
  return plan;
}

async function assertBuildingAndFloorExist(buildingId?: string, floorId?: string): Promise<void> {
  if (buildingId != null && buildingId !== '') {
    if (!mongoose.isValidObjectId(buildingId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'معرّف المبنى غير صحيح');
    }
    if ((await BuildingModel.exists({ _id: buildingId })) == null) {
      throw notFoundError('المبنى المطلوب غير موجود');
    }
  }
  if (floorId != null && floorId !== '') {
    if (!mongoose.isValidObjectId(floorId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'معرّف الدور غير صحيح');
    }
    if ((await FloorModel.exists({ _id: floorId })) == null) {
      throw notFoundError('الدور المطلوب غير موجود');
    }
  }
}

async function persistPlanFile(
  req: AuthenticatedRequest,
): Promise<{ storedFile: StoredFileDocument; inspection: Awaited<ReturnType<typeof inspectPlanFile>> }> {
  if (req.file == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف المخطط');
  }
  const persistInput: PersistUploadedFileInput = {
    tempFilePath: req.file.path,
    originalName: req.file.originalname,
    uploadedById: req.user.id,
    category: 'floor_plan',
    allowedMimeTypes: PLAN_MIME_TYPES,
    linkedEntityType: 'floor_plan',
  };
  const storedFile = await persistUploadedFile(persistInput);
  try {
    const buffer = await fs.readFile(resolveStoredFilePath(storedFile));
    const inspection = await inspectPlanFile(buffer, storedFile.mimeType);
    return { storedFile, inspection };
  } catch (err) {
    await removePersistedFile(storedFile);
    throw err;
  }
}

floorPlansRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const query = planListQuerySchema.parse(req.query);
    const filter: Record<string, string> = {};
    if (query.buildingId != null && query.buildingId !== '') filter.buildingId = query.buildingId;
    if (query.floorId != null && query.floorId !== '') filter.floorId = query.floorId;
    const plans = (await FloorPlanModel.find(filter)
      .sort({ updatedAt: -1 })
      .lean()) as unknown as FloorPlanDocument[];
    const fileInfo = await loadFileInfo(plans.flatMap((plan) => plan.versions.map((v) => v.fileId)));
    res.json(plans.map((plan) => toFloorPlanView(plan, fileInfo)));
  } catch (err) {
    next(err);
  }
});

floorPlansRouter.get('/:id', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const plan = await findPlanOr404(req.params.id as string);
    res.json(await toFloorPlanDetail(plan));
  } catch (err) {
    next(err);
  }
});

floorPlansRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  handleDocumentUpload,
  async (req, res, next) => {
    let storedFile: StoredFileDocument | null = null;
    try {
      const authReq = req as AuthenticatedRequest;
      const form = planFormSchema.parse(req.body);
      await assertBuildingAndFloorExist(form.buildingId, form.floorId);
      const persisted = await persistPlanFile(authReq);
      storedFile = persisted.storedFile;
      const { inspection } = persisted;
      const plan = await runAudited(
        async (session) => {
          const [created] = await FloorPlanModel.create(
            [
              {
                scope: form.scope,
                buildingId: form.buildingId || undefined,
                floorId: form.floorId || undefined,
                titleAr: form.titleAr,
                currentVersion: 1,
                fileId: storedFile!.fileId,
                fileKind: inspection.fileKind,
                pageCount: inspection.pageCount,
                pageDimensions: inspection.pageDimensions,
                versions: [
                  {
                    version: 1,
                    fileId: storedFile!.fileId,
                    uploadedById: authReq.user.id,
                    uploadedAt: new Date(),
                    notes: form.notes,
                  },
                ],
                customMarkers: [],
              },
            ],
            session ? { session } : undefined,
          );
          await StoredFileModel.updateOne(
            { fileId: storedFile!.fileId },
            { linkedEntityId: created!._id.toString() },
            session ? { session } : undefined,
          );
          return created!;
        },
        (created) => [
          {
            actor: actorOf(authReq),
            entityType: 'floor_plan',
            entityId: created._id.toString(),
            entityCode: created.titleAr,
            actionAr: 'رفع مخطط جديد',
            newState: { currentVersion: 1, fileKind: created.fileKind, pageCount: created.pageCount },
          },
        ],
      );
      res.status(201).json(await toFloorPlanDetail(plan));
    } catch (err) {
      if (storedFile != null) await removePersistedFile(storedFile).catch(() => undefined);
      next(err);
    }
  },
);

floorPlansRouter.post(
  '/:id/versions',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  handleDocumentUpload,
  async (req, res, next) => {
    let storedFile: StoredFileDocument | null = null;
    try {
      const authReq = req as AuthenticatedRequest;
      const plan = await findPlanOr404(req.params.id as string);
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined;
      const persisted = await persistPlanFile(authReq);
      storedFile = persisted.storedFile;
      const { inspection } = persisted;
      const previousVersion = plan.currentVersion;
      const updated = await runAudited(
        async (session) => {
          plan.versions.push({
            version: previousVersion + 1,
            fileId: storedFile!.fileId,
            uploadedById: new mongoose.Types.ObjectId(authReq.user.id),
            uploadedAt: new Date(),
            notes: notes || undefined,
          });
          plan.currentVersion = previousVersion + 1;
          plan.fileId = storedFile!.fileId;
          plan.fileKind = inspection.fileKind;
          plan.pageCount = inspection.pageCount;
          plan.pageDimensions = inspection.pageDimensions;
          plan.userModifiedAt = new Date();
          await plan.save(session ? { session } : undefined);
          await StoredFileModel.updateOne(
            { fileId: storedFile!.fileId },
            { linkedEntityId: plan._id.toString() },
            session ? { session } : undefined,
          );
          return plan;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'floor_plan',
            entityId: saved._id.toString(),
            entityCode: saved.titleAr,
            actionAr: 'رفع نسخة محدثة من المخطط',
            previousState: { currentVersion: previousVersion },
            newState: { currentVersion: saved.currentVersion },
          },
        ],
      );
      res.status(201).json(await toFloorPlanDetail(updated));
    } catch (err) {
      if (storedFile != null) await removePersistedFile(storedFile).catch(() => undefined);
      next(err);
    }
  },
);

async function applyMarkerUpdate(
  plan: mongoose.HydratedDocument<FloorPlanDocument>,
  update: PlanMarkerUpdate,
  session: mongoose.ClientSession | undefined,
): Promise<void> {
  const position = {
    floorPlanId: plan._id,
    pageNumber: update.pageNumber,
    xPercent: update.xPercent,
    yPercent: update.yPercent,
  };
  const options = session ? { session } : undefined;
  const now = new Date();
  switch (update.kind) {
    case 'space': {
      const result = await SpaceModel.updateOne(
        { _id: update.id },
        { $set: { mapPosition: position, userModifiedAt: now } },
        options,
      );
      if (result.matchedCount === 0) throw notFoundError('الفراغ المطلوب غير موجود');
      return;
    }
    case 'equipment': {
      const result = await EquipmentItemModel.updateOne(
        { _id: update.id },
        { $set: { mapPosition: position, userModifiedAt: now } },
        options,
      );
      if (result.matchedCount === 0) throw notFoundError('المعدة المطلوبة غير موجودة');
      return;
    }
    case 'handover_point': {
      const handoverPoint = await HandoverPointModel.findById(update.id);
      if (handoverPoint == null) throw notFoundError('نقطة الاستلام المطلوبة غير موجودة');
      // R2-018: Final-Handover locks point markers too. The guard runs inside
      // the audited mutation/session, so a concurrently approved plan cannot
      // race a marker move.
      await assertPointUnlocked(handoverPoint, session);
      const result = await HandoverPointModel.updateOne(
        { _id: update.id },
        { $set: { mapMarker: position, userModifiedAt: now } },
        options,
      );
      if (result.matchedCount === 0) throw notFoundError('نقطة الاستلام المطلوبة غير موجودة');
      return;
    }
    case 'custom': {
      const index = resolveCustomMarkerIndex(plan, update.id);
      if (index < 0) throw notFoundError('العلامة المخصصة المطلوبة غير موجودة');
      const marker = plan.customMarkers[index]!;
      marker.pageNumber = update.pageNumber;
      marker.xPercent = update.xPercent;
      marker.yPercent = update.yPercent;
      plan.userModifiedAt = now;
      await plan.save(options);
      return;
    }
  }
}

export function resolveCustomMarkerIndex(
  plan: FloorPlanDocument,
  markerRef: string,
): number {
  const byId = plan.customMarkers.findIndex((marker) => marker.markerId === markerRef);
  if (byId >= 0) return byId;
  const legacyMatch = /^custom-(\d+)$/.exec(markerRef);
  if (legacyMatch != null) {
    const index = Number(legacyMatch[1]);
    if (index < plan.customMarkers.length && plan.customMarkers[index]?.markerId == null) {
      return index;
    }
  }
  return -1;
}

floorPlansRouter.patch(
  '/:id/markers',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const plan = await findPlanOr404(req.params.id as string);
      const { updates } = updatePlanMarkersSchema.parse(req.body);
      for (const update of updates) {
        if (update.pageNumber > plan.pageCount) {
          throw new AppError(
            422,
            'VALIDATION_ERROR',
            `رقم الصفحة ${update.pageNumber} يتجاوز عدد صفحات المخطط (${plan.pageCount})`,
          );
        }
      }
      const updated = await runAudited(
        async (session) => {
          for (const update of updates) {
            await applyMarkerUpdate(plan, update, session);
          }
          return plan;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'floor_plan',
            entityId: saved._id.toString(),
            entityCode: saved.titleAr,
            actionAr: 'ضبط مواقع العلامات على المخطط',
            newState: { updatedMarkers: updates.length },
          },
        ],
      );
      res.json(await toFloorPlanDetail(updated));
    } catch (err) {
      next(err);
    }
  },
);

floorPlansRouter.post(
  '/:id/markers',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const plan = await findPlanOr404(req.params.id as string);
      const input = createCustomMarkerSchema.parse(req.body);
      if (input.pageNumber > plan.pageCount) {
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          `رقم الصفحة ${input.pageNumber} يتجاوز عدد صفحات المخطط (${plan.pageCount})`,
        );
      }
      const markerId = ulid();
      await runAudited(
        async (session) => {
          plan.customMarkers.push({ markerId, ...input });
          plan.userModifiedAt = new Date();
          await plan.save(session ? { session } : undefined);
          return plan;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'floor_plan',
            entityId: saved._id.toString(),
            entityCode: saved.titleAr,
            actionAr: 'إضافة علامة مخصصة على المخطط',
            newState: { markerId, labelAr: input.labelAr },
          },
        ],
      );
      const created: PlanMarker = { kind: 'custom', markerId, ...input };
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  },
);

floorPlansRouter.delete(
  '/:id/markers/:markerId',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const plan = await findPlanOr404(req.params.id as string);
      const markerRef = req.params.markerId as string;
      const index = resolveCustomMarkerIndex(plan, markerRef);
      if (index < 0) throw notFoundError('العلامة المخصصة المطلوبة غير موجودة');
      const updated = await runAudited(
        async (session) => {
          plan.customMarkers.splice(index, 1);
          plan.userModifiedAt = new Date();
          await plan.save(session ? { session } : undefined);
          return plan;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'floor_plan',
            entityId: saved._id.toString(),
            entityCode: saved.titleAr,
            actionAr: 'حذف علامة مخصصة من المخطط',
            previousState: { markerId: markerRef },
          },
        ],
      );
      res.json(await toFloorPlanDetail(updated));
    } catch (err) {
      next(err);
    }
  },
);
