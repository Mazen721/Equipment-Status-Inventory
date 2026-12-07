import { Router, type Request } from 'express';
import mongoose, { type HydratedDocument } from 'mongoose';
import multer from 'multer';
import {
  ROOM_ATTRIBUTE_KEYS,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPES,
  archiveToggleSchema,
  createSpaceSchema,
  extractPeripheralsSummary,
  updateSpaceSchema,
  type RoomAttributeKey,
  type Space,
  type SpaceDetail,
  type SpaceListItem,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { AuditEntryModel } from '../models/audit-entry.model.js';
import { BuildingModel } from '../models/building.model.js';
import { FloorModel } from '../models/floor.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import {
  SpaceModel,
  type PeripheralsSummaryDocument,
  type RoomAttributeValueDocument,
  type SpaceDocument,
} from '../models/space.model.js';
import { recordAuditEntry, runAudited, type AuditActor } from '../services/audit.service.js';
import {
  buildSpacesSurveyWorkbookBuffer,
  importSpacesSurveyWorkbook,
  type SpaceSurveyExportRow,
} from '../services/excel-spaces.service.js';
import { loadSpacesRollups } from '../services/spaces-rollup.service.js';

export const spacesRouter = Router();

const spacesQuerySchema = z.object({
  buildingId: z.string().min(1).optional(),
  floorId: z.string().min(1).optional(),
  spaceType: z.enum(SPACE_TYPES).optional(),
  attributeKey: z.enum(ROOM_ATTRIBUTE_KEYS).optional(),
  attributeState: z.enum(ROOM_ATTRIBUTE_STATES).optional(),
  search: z.string().trim().min(1).optional(),
  includeArchived: z.coerce.boolean().default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const exportQuerySchema = z.object({
  buildingId: z.string().min(1).optional(),
});

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

function toSpaceDTO(
  space: SpaceDocument,
  buildingCode: string,
  floorLabelAr: string,
): SpaceListItem {
  const dto: Space = {
    id: space._id.toString(),
    buildingId: space.buildingId.toString(),
    floorId: space.floorId.toString(),
    code: space.code,
    rawCode: space.rawCode,
    nameAr: space.nameAr,
    spaceType: space.spaceType,
    studentCapacity: space.studentCapacity,
    areaSqm: space.areaSqm,
    attributes: space.attributes,
    peripheralsSummary: space.peripheralsSummary,
    mapPosition:
      space.mapPosition == null
        ? undefined
        : {
            floorPlanId: space.mapPosition.floorPlanId?.toString(),
            pageNumber: space.mapPosition.pageNumber,
            xPercent: space.mapPosition.xPercent,
            yPercent: space.mapPosition.yPercent,
          },
    isArchived: space.isArchived,
    archivedAt: space.archivedAt,
    archivedById: space.archivedById?.toString(),
    seededFromSource: space.seededFromSource,
    userModifiedAt: space.userModifiedAt,
  };
  return { ...dto, buildingCode, floorLabelAr };
}

function unknownAttributes(): Record<RoomAttributeKey, RoomAttributeValueDocument> {
  const attributes = {} as Record<RoomAttributeKey, RoomAttributeValueDocument>;
  for (const key of ROOM_ATTRIBUTE_KEYS) attributes[key] = { state: 'unknown' };
  return attributes;
}

// The peripheral counters are a projection of the computers/notes attribute
// text (research §4.4 grammar); when a write changes those attributes
// without supplying counters, re-derive them so the two never drift apart.
function derivePeripheralsSummary(
  spaceType: SpaceDocument['spaceType'],
  attributes: Record<RoomAttributeKey, RoomAttributeValueDocument>,
): PeripheralsSummaryDocument {
  const computers = attributes.lecturerLabComputers;
  const notes = attributes.additionalNotes;
  return extractPeripheralsSummary({
    computersText: computers?.rawText ?? computers?.specNote ?? null,
    notesText: notes?.rawText ?? notes?.specNote ?? null,
    spaceType,
  });
}

async function findSpaceOr404(
  id: string | string[],
): Promise<HydratedDocument<SpaceDocument>> {
  const space = await SpaceModel.findById(id);
  if (space == null) throw notFoundError('الفراغ المطلوب غير موجود');
  return space;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

spacesRouter.get('/rollups', requireAuth, requirePasswordChanged, async (_req, res, next) => {
  try {
    res.json(await loadSpacesRollups());
  } catch (err) {
    next(err);
  }
});

spacesRouter.get(
  '/export-excel',
  requireAuth,
  requirePasswordChanged,
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const query = exportQuerySchema.parse(req.query);
      const filter: Record<string, unknown> = { isArchived: false };
      if (query.buildingId != null) filter.buildingId = query.buildingId;
      const [spaces, buildings, floors] = await Promise.all([
        SpaceModel.find(filter).sort({ code: 1 }),
        BuildingModel.find(),
        FloorModel.find(),
      ]);
      const buildingById = new Map(buildings.map((b) => [b._id.toString(), b]));
      const floorLabelById = new Map(floors.map((f) => [f._id.toString(), f.labelAr]));
      const rows: SpaceSurveyExportRow[] = spaces.map((space) => ({
        buildingCode: buildingById.get(space.buildingId.toString())?.code ?? '',
        floorLabelAr: floorLabelById.get(space.floorId.toString()) ?? '',
        code: space.code,
        nameAr: space.nameAr,
        spaceType: space.spaceType,
        studentCapacity: space.studentCapacity,
        areaSqm: space.areaSqm,
        attributes: space.attributes,
      }));
      const buffer = await buildSpacesSurveyWorkbookBuffer(rows);
      // Report exports are auditable events (contract §2 alias rule).
      await recordAuditEntry({
        actor: actorOf(authReq),
        entityType: 'report',
        entityId: query.buildingId ?? 'campus',
        actionAr: 'تصدير مسح الفراغات إلى Excel',
        tone: 'standard',
        newState: { reportType: 'spaces-survey', exportedSpaces: rows.length },
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="spaces-survey.xlsx"',
      );
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  },
);

spacesRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const query = spacesQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (!query.includeArchived || authReq.user.role !== 'admin') {
      filter.isArchived = false;
    }
    if (query.buildingId != null) filter.buildingId = query.buildingId;
    if (query.floorId != null) filter.floorId = query.floorId;
    if (query.spaceType != null) filter.spaceType = query.spaceType;
    if (query.attributeKey != null && query.attributeState != null) {
      filter[`attributes.${query.attributeKey}.state`] = query.attributeState;
    }
    if (query.search != null) {
      const pattern = new RegExp(escapeRegExp(query.search), 'i');
      filter.$or = [{ code: pattern }, { nameAr: pattern }];
    }
    const [spaces, total, buildings, floors] = await Promise.all([
      SpaceModel.find(filter)
        .sort({ code: 1 })
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize),
      SpaceModel.countDocuments(filter),
      BuildingModel.find().select('code'),
      FloorModel.find().select('labelAr'),
    ]);
    const buildingCodeById = new Map(buildings.map((b) => [b._id.toString(), b.code]));
    const floorLabelById = new Map(floors.map((f) => [f._id.toString(), f.labelAr]));
    res.json({
      spaces: spaces.map((space) =>
        toSpaceDTO(
          space,
          buildingCodeById.get(space.buildingId.toString()) ?? '',
          floorLabelById.get(space.floorId.toString()) ?? '',
        ),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    });
  } catch (err) {
    next(err);
  }
});

spacesRouter.get('/:id', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const space = await findSpaceOr404(req.params.id);
    const [building, floor, points, timeline] = await Promise.all([
      BuildingModel.findById(space.buildingId),
      FloorModel.findById(space.floorId),
      HandoverPointModel.find({ spaceId: space._id, isArchived: false }).sort({ code: 1 }),
      AuditEntryModel.find({ entityType: 'space', entityId: space._id.toString() })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);
    const detail: SpaceDetail = {
      ...toSpaceDTO(space, building?.code ?? '', floor?.labelAr ?? ''),
      buildingNameAr: building?.nameAr ?? '',
      floorLevel: floor?.level ?? 'ground',
      linkedHandoverPoints: points.map((point) => ({
        id: point._id.toString(),
        code: point.code,
        titleAr: point.titleAr,
        status: point.status,
        systemId: point.systemId.toString(),
      })),
      auditTimeline: timeline.map((entry) => ({
        ...entry,
        id: entry._id.toString(),
        actorId: entry.actorId.toString(),
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })) as SpaceDetail['auditTimeline'],
    };
    res.json({ space: detail });
  } catch (err) {
    next(err);
  }
});

spacesRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createSpaceSchema.parse(req.body);
      const [building, floor] = await Promise.all([
        BuildingModel.findById(input.buildingId),
        FloorModel.findById(input.floorId),
      ]);
      if (building == null) throw new AppError(422, 'VALIDATION_ERROR', 'المبنى المحدد غير موجود');
      if (floor == null || floor.buildingId.toString() !== building._id.toString()) {
        throw new AppError(422, 'VALIDATION_ERROR', 'الدور المحدد غير موجود أو لا يتبع هذا المبنى');
      }
      const duplicate = await SpaceModel.findOne({
        buildingId: building._id,
        code: input.code,
      });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد فراغ مسجل بنفس الكود في هذا المبنى');
      }
      const attributes = unknownAttributes();
      if (input.attributes != null) {
        for (const key of ROOM_ATTRIBUTE_KEYS) {
          const value = input.attributes[key];
          if (value != null) attributes[key] = value;
        }
      }
      const created = await runAudited(
        async (session) => {
          const [space] = await SpaceModel.create(
            [
              {
                buildingId: building._id,
                floorId: floor._id,
                code: input.code,
                rawCode: input.rawCode ?? input.code,
                nameAr: input.nameAr,
                spaceType: input.spaceType,
                studentCapacity: input.studentCapacity ?? null,
                areaSqm: input.areaSqm ?? null,
                attributes,
                peripheralsSummary:
                  input.peripheralsSummary ??
                  derivePeripheralsSummary(input.spaceType, attributes),
                mapPosition: input.mapPosition,
                seededFromSource: false,
              },
            ],
            session ? { session } : undefined,
          );
          return space as SpaceDocument;
        },
        (space) => [
          {
            actor: actorOf(authReq),
            entityType: 'space',
            entityId: space._id.toString(),
            entityCode: space.code,
            actionAr: 'إضافة فراغ إلى المبنى',
            tone: 'success',
            newState: { nameAr: space.nameAr, spaceType: space.spaceType },
          },
        ],
      );
      res
        .status(201)
        .json({ space: toSpaceDTO(created, building.code, floor.labelAr) });
    } catch (err) {
      next(err);
    }
  },
);

spacesRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateSpaceSchema.parse(req.body);
      const space = await findSpaceOr404(req.params.id);
      if (patch.floorId != null) {
        const floor = await FloorModel.findById(patch.floorId);
        if (floor == null || floor.buildingId.toString() !== space.buildingId.toString()) {
          throw new AppError(
            422,
            'VALIDATION_ERROR',
            'الدور المحدد غير موجود أو لا يتبع مبنى هذا الفراغ',
          );
        }
      }
      const changedAttributeKeys =
        patch.attributes == null
          ? []
          : ROOM_ATTRIBUTE_KEYS.filter((key) => patch.attributes?.[key] != null);
      const previousState: Record<string, unknown> = {
        nameAr: space.nameAr,
        spaceType: space.spaceType,
        attributes: Object.fromEntries(
          changedAttributeKeys.map((key) => [key, space.attributes[key]?.state ?? 'unknown']),
        ),
      };
      const updated = await runAudited(
        async (session) => {
          if (patch.nameAr != null) space.nameAr = patch.nameAr;
          if (patch.spaceType != null) space.spaceType = patch.spaceType;
          if (patch.studentCapacity !== undefined) space.studentCapacity = patch.studentCapacity;
          if (patch.areaSqm !== undefined) space.areaSqm = patch.areaSqm;
          if (patch.floorId != null) {
            space.floorId = new mongoose.Types.ObjectId(patch.floorId);
          }
          if (patch.attributes != null) {
            const merged = { ...space.attributes };
            for (const key of changedAttributeKeys) {
              merged[key] = patch.attributes[key]!;
            }
            space.attributes = merged;
          }
          if (patch.mapPosition !== undefined) {
            space.mapPosition = {
              floorPlanId:
                patch.mapPosition.floorPlanId != null
                  ? new mongoose.Types.ObjectId(patch.mapPosition.floorPlanId)
                  : undefined,
              pageNumber: patch.mapPosition.pageNumber,
              xPercent: patch.mapPosition.xPercent,
              yPercent: patch.mapPosition.yPercent,
            };
          }
          const peripheralsTouched =
            changedAttributeKeys.includes('lecturerLabComputers') ||
            changedAttributeKeys.includes('additionalNotes');
          if (patch.peripheralsSummary != null) {
            space.peripheralsSummary = patch.peripheralsSummary;
          } else if (peripheralsTouched || patch.spaceType != null) {
            space.peripheralsSummary = derivePeripheralsSummary(space.spaceType, space.attributes);
          }
          // Any API edit is a user edit: stamping userModifiedAt protects
          // the record from seed/import overwrites (FR-024).
          space.userModifiedAt = new Date();
          await space.save(session ? { session } : undefined);
          return space;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'space',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr:
              changedAttributeKeys.length > 0
                ? 'تعديل ملف جاهزية فراغ'
                : 'تعديل بيانات فراغ',
            tone: 'standard',
            previousState,
            newState: {
              nameAr: saved.nameAr,
              spaceType: saved.spaceType,
              attributes: Object.fromEntries(
                changedAttributeKeys.map((key) => [key, saved.attributes[key]?.state ?? 'unknown']),
              ),
            },
          },
        ],
      );
      const [building, floor] = await Promise.all([
        BuildingModel.findById(updated.buildingId).select('code'),
        FloorModel.findById(updated.floorId).select('labelAr'),
      ]);
      res.json({ space: toSpaceDTO(updated, building?.code ?? '', floor?.labelAr ?? '') });
    } catch (err) {
      next(err);
    }
  },
);

spacesRouter.patch(
  '/:id/archive',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { isArchived } = archiveToggleSchema.parse(req.body);
      const space = await findSpaceOr404(req.params.id);
      const updated = await runAudited(
        async (session) => {
          space.isArchived = isArchived;
          space.archivedAt = isArchived ? new Date() : null;
          space.archivedById = isArchived
            ? new mongoose.Types.ObjectId(authReq.user.id)
            : null;
          space.userModifiedAt = new Date();
          await space.save(session ? { session } : undefined);
          return space;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'space',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: isArchived ? 'أرشفة فراغ' : 'إلغاء أرشفة فراغ',
            tone: isArchived ? 'danger' : 'success',
            newState: { isArchived: saved.isArchived },
          },
        ],
      );
      const [building, floor] = await Promise.all([
        BuildingModel.findById(updated.buildingId).select('code'),
        FloorModel.findById(updated.floorId).select('labelAr'),
      ]);
      res.json({ space: toSpaceDTO(updated, building?.code ?? '', floor?.labelAr ?? '') });
    } catch (err) {
      next(err);
    }
  },
);

const surveyUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

spacesRouter.post(
  '/import-excel',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  surveyUpload.single('file'),
  async (req: Request, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (req.file == null) {
        throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف Excel (.xlsx) للاستيراد');
      }
      const buildingId =
        typeof req.body?.buildingId === 'string' && req.body.buildingId !== ''
          ? req.body.buildingId
          : undefined;
      const result = await importSpacesSurveyWorkbook(req.file.buffer, buildingId);
      await recordAuditEntry({
        actor: actorOf(authReq),
        entityType: 'space',
        entityId: buildingId ?? 'campus',
        actionAr: 'استيراد مسح الفراغات من ملف Excel',
        tone: result.rowErrors.length > 0 ? 'danger' : 'success',
        newState: {
          upsertedCount: result.upsertedCount,
          skippedUserModifiedCount: result.skippedUserModifiedCount,
          rowErrorsCount: result.rowErrors.length,
        },
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);
