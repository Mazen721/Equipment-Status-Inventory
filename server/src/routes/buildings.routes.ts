import { Router } from 'express';
import mongoose, { type HydratedDocument } from 'mongoose';
import {
  FLOOR_LEVELS,
  FLOOR_LEVEL_LABELS_AR,
  FLOOR_LEVEL_SORT_ORDER,
  archiveToggleSchema,
  createBuildingSchema,
  createFloorSchema,
  updateBuildingSchema,
  type Building,
  type BuildingListItem,
  type Floor,
} from 'shared';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { referenceDataCache } from '../middleware/cache.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import { BuildingModel, type BuildingDocument } from '../models/building.model.js';
import { FloorModel, type FloorDocument } from '../models/floor.model.js';
import { HandoverPointModel } from '../models/handover-point.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';
import { invalidateReferenceNameMaps } from '../services/reference-cache.js';
import {
  emptySpaceRollupTotals,
  loadSpacesRollups,
  toBuildingReadinessRollup,
} from '../services/spaces-rollup.service.js';

export const buildingsRouter = Router();

const buildingsQuerySchema = z.object({
  includeArchived: z.coerce.boolean().default(false),
});

function toBuildingDTO(building: BuildingDocument): Building {
  return {
    id: building._id.toString(),
    code: building.code,
    nameAr: building.nameAr,
    nameEn: building.nameEn,
    facultyAr: building.facultyAr,
    isOutdoorZone: building.isOutdoorZone,
    fiberConnectivity: building.fiberConnectivity,
    mdfCount: building.mdfCount,
    sortOrder: building.sortOrder,
    isArchived: building.isArchived,
  };
}

function toFloorDTO(floor: FloorDocument): Floor {
  return {
    id: floor._id.toString(),
    buildingId: floor.buildingId.toString(),
    level: floor.level,
    labelAr: floor.labelAr,
    sortOrder: floor.sortOrder,
    hasIdf: floor.hasIdf,
  };
}

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

async function findBuildingOr404(
  id: string | string[],
): Promise<HydratedDocument<BuildingDocument>> {
  const building = await BuildingModel.findById(id);
  if (building == null) throw notFoundError('المبنى المطلوب غير موجود');
  return building;
}

buildingsRouter.get('/', requireAuth, requirePasswordChanged, referenceDataCache, async (req, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const query = buildingsQuerySchema.parse(req.query);
    // Archived buildings stay hidden from everyone except an admin who
    // explicitly asks for them (data-model.md §1.4).
    const includeArchived = query.includeArchived && authReq.user.role === 'admin';
    const buildings = (await BuildingModel.find(includeArchived ? {} : { isArchived: false })
      .sort({ sortOrder: 1 })
      .lean()) as unknown as BuildingDocument[];
    const [floorCounts, rollups, pointCounts] = await Promise.all([
      FloorModel.aggregate<{ _id: unknown; count: number }>([
        { $group: { _id: '$buildingId', count: { $sum: 1 } } },
      ]),
      // Rollups cover active buildings only; reuse the rows just fetched
      // instead of querying buildings a second time inside the rollup.
      loadSpacesRollups(
        buildings
          .filter((building) => !building.isArchived)
          .map((building) => ({ _id: building._id, code: building.code, nameAr: building.nameAr })),
      ),
      HandoverPointModel.aggregate<{ _id: unknown; total: number; passed: number }>([
        { $match: { isArchived: false } },
        {
          $group: {
            _id: '$buildingId',
            total: { $sum: 1 },
            passed: { $sum: { $cond: [{ $eq: ['$status', 'passed'] }, 1, 0] } },
          },
        },
      ]),
    ]);
    const floorCountByBuildingId = new Map(
      floorCounts.map((row) => [String(row._id), row.count]),
    );
    const rollupByBuildingId = new Map(
      rollups.buildings.map((rollup) => [rollup.buildingId, rollup]),
    );
    const pointsByBuildingId = new Map(
      pointCounts.map((row) => [String(row._id), row]),
    );
    const items: BuildingListItem[] = buildings.map((building) => {
      const buildingId = building._id.toString();
      const points = pointsByBuildingId.get(buildingId);
      const totalPoints = points?.total ?? 0;
      const passedPoints = points?.passed ?? 0;
      return {
        ...toBuildingDTO(building),
        floorCount: floorCountByBuildingId.get(buildingId) ?? 0,
        // Archived buildings are absent from the rollup map (rollups cover
        // active buildings only), so they report zeroed readiness here.
        readiness: toBuildingReadinessRollup(
          rollupByBuildingId.get(buildingId) ?? emptySpaceRollupTotals(),
        ),
        handoverProgress: {
          totalPoints,
          passedPoints,
          completionPercentage:
            totalPoints === 0 ? null : Math.round((passedPoints / totalPoints) * 100),
        },
      };
    });
    res.json({ buildings: items });
  } catch (err) {
    next(err);
  }
});

buildingsRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createBuildingSchema.parse(req.body);
      const duplicate = await BuildingModel.findOne({ code: input.code });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد مبنى مسجل بنفس الرمز في الحرم الجامعي');
      }
      const floorLevels = input.floorLevels ?? [...FLOOR_LEVELS];
      const created = await runAudited(
        async (session) => {
          const [building] = await BuildingModel.create(
            [
              {
                code: input.code,
                nameAr: input.nameAr,
                nameEn: input.nameEn,
                facultyAr: input.facultyAr,
                isOutdoorZone: input.isOutdoorZone,
                fiberConnectivity: input.fiberConnectivity,
                mdfCount: input.mdfCount,
                sortOrder: input.sortOrder,
                seededFromSource: false,
              },
            ],
            session ? { session } : undefined,
          );
          const buildingDoc = building as BuildingDocument;
          // Default floors arrive with the building so it is usable
          // immediately (contract §2: "Add new campus building + default floors").
          await FloorModel.create(
            floorLevels.map((level) => ({
              buildingId: buildingDoc._id,
              level,
              labelAr: FLOOR_LEVEL_LABELS_AR[level],
              sortOrder: FLOOR_LEVEL_SORT_ORDER[level],
              hasIdf: level !== 'ground',
              seededFromSource: false,
            })),
            session ? { session } : undefined,
          );
          return buildingDoc;
        },
        (building) => [
          {
            actor: actorOf(authReq),
            entityType: 'building',
            entityId: building._id.toString(),
            entityCode: building.code,
            actionAr: 'إضافة مبنى إلى الحرم الجامعي',
            tone: 'success',
            newState: { nameAr: building.nameAr, floorCount: floorLevels.length },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.status(201).json({ building: toBuildingDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);

buildingsRouter.patch(
  '/:id',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const patch = updateBuildingSchema.parse(req.body);
      const building = await findBuildingOr404(req.params.id);
      const previousState = {
        nameAr: building.nameAr,
        fiberConnectivity: building.fiberConnectivity,
        mdfCount: building.mdfCount,
      };
      const updated = await runAudited(
        async (session) => {
          Object.assign(building, patch);
          building.userModifiedAt = new Date();
          await building.save(session ? { session } : undefined);
          return building;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'building',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: 'تعديل بيانات مبنى',
            tone: 'standard',
            previousState,
            newState: {
              nameAr: saved.nameAr,
              fiberConnectivity: saved.fiberConnectivity,
              mdfCount: saved.mdfCount,
            },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.json({ building: toBuildingDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);

buildingsRouter.patch(
  '/:id/archive',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { isArchived } = archiveToggleSchema.parse(req.body);
      const building = await findBuildingOr404(req.params.id);
      const updated = await runAudited(
        async (session) => {
          building.isArchived = isArchived;
          building.archivedAt = isArchived ? new Date() : null;
          building.archivedById = isArchived
            ? new mongoose.Types.ObjectId(authReq.user.id)
            : null;
          building.userModifiedAt = new Date();
          await building.save(session ? { session } : undefined);
          return building;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'building',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: isArchived ? 'أرشفة مبنى' : 'إلغاء أرشفة مبنى',
            tone: isArchived ? 'danger' : 'success',
            newState: { isArchived: saved.isArchived },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.json({ building: toBuildingDTO(updated) });
    } catch (err) {
      next(err);
    }
  },
);

buildingsRouter.get('/:id/floors', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const building = await findBuildingOr404(req.params.id);
    const floors = await FloorModel.find({ buildingId: building._id }).sort({ sortOrder: 1 });
    res.json({ floors: floors.map(toFloorDTO) });
  } catch (err) {
    next(err);
  }
});

buildingsRouter.post(
  '/:id/floors',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const input = createFloorSchema.parse(req.body);
      const building = await findBuildingOr404(req.params.id);
      const duplicate = await FloorModel.findOne({
        buildingId: building._id,
        level: input.level,
      });
      if (duplicate != null) {
        throw new AppError(409, 'CONFLICT', 'هذا الدور مسجل بالفعل في هذا المبنى');
      }
      const created = await runAudited(
        async (session) => {
          const [floor] = await FloorModel.create(
            [
              {
                buildingId: building._id,
                level: input.level,
                labelAr: input.labelAr ?? FLOOR_LEVEL_LABELS_AR[input.level],
                sortOrder: FLOOR_LEVEL_SORT_ORDER[input.level],
                hasIdf: input.hasIdf,
                seededFromSource: false,
              },
            ],
            session ? { session } : undefined,
          );
          return floor as FloorDocument;
        },
        (floor) => [
          {
            actor: actorOf(authReq),
            entityType: 'building',
            entityId: building._id.toString(),
            entityCode: building.code,
            actionAr: 'إضافة دور إلى المبنى',
            tone: 'success',
            newState: { floorId: floor._id.toString(), level: floor.level, labelAr: floor.labelAr },
          },
        ],
      );
      invalidateReferenceNameMaps();
      res.status(201).json({ floor: toFloorDTO(created) });
    } catch (err) {
      next(err);
    }
  },
);
