import { z } from 'zod';
import {
  EQUIPMENT_STATUSES,
  FLOOR_LEVELS,
  ROOM_ATTRIBUTE_KEYS,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPES,
  type EquipmentStatus,
  type FloorLevel,
  type InspectionStatus,
  type RoomAttributeKey,
  type RoomAttributeState,
  type SpaceType,
} from '../enums.js';
import type { AuditEntry } from './reports.schema.js';

const objectId = z.string().min(1);

// data-model.md §1.4 mixins. Provenance (seededFromSource/userModifiedAt/
// importedAt) and archive metadata (archivedAt/archivedById) stay in the
// database for seed/import protection, but are NOT shipped in DTOs: no
// client code reads them and they cost ~46–64 B on every list row
// (2026-12-10 second-pass perf audit — «داتا ملهاش لازمة»).
export const provenanceFields = {};
export const archiveFields = {
  isArchived: z.boolean().optional(),
};

export const buildingSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  nameAr: z.string().min(1),
  nameEn: z.string().optional(),
  facultyAr: z.string().optional(),
  isOutdoorZone: z.boolean(),
  fiberConnectivity: z.enum(['dual_path', 'single_path', 'not_connected']),
  mdfCount: z.number().int().min(0),
  sortOrder: z.number(),
  ...archiveFields,
  ...provenanceFields,
});
export type Building = z.infer<typeof buildingSchema>;

export const floorSchema = z.object({
  id: objectId.optional(),
  buildingId: objectId,
  level: z.enum(FLOOR_LEVELS),
  labelAr: z.string().min(1),
  sortOrder: z.number().int(),
  hasIdf: z.boolean(),
  ...provenanceFields,
});
export type Floor = z.infer<typeof floorSchema>;

export const roomAttributeValueSchema = z.object({
  state: z.enum(ROOM_ATTRIBUTE_STATES),
  quantity: z.number().int().min(0).optional(),
  sizeInches: z.number().int().min(0).optional(),
  specNote: z.string().optional(),
  rawText: z.string().optional(),
});

export const peripheralsSummarySchema = z.object({
  labPcCount: z.number().int().min(0),
  officePcCount: z.number().int().min(0),
  zeroThinClientCount: z.number().int().min(0),
  printerBwCount: z.number().int().min(0),
  printerColorCount: z.number().int().min(0),
  copierCount: z.number().int().min(0),
  scannerCount: z.number().int().min(0),
});

// Per-page normalized pin (data-model.md §2.4): every field optional, the
// coordinates are percentages of that page's own dimensions.
export const mapPositionSchema = z.object({
  floorPlanId: objectId.optional(),
  pageNumber: z.number().int().min(1).optional(),
  xPercent: z.number().min(0).max(100).optional(),
  yPercent: z.number().min(0).max(100).optional(),
});
export type MapPosition = z.infer<typeof mapPositionSchema>;

export const spaceSchema = z.object({
  id: objectId.optional(),
  buildingId: objectId,
  floorId: objectId.optional(),
  code: z.string().min(1),
  rawCode: z.string().optional(),
  nameAr: z.string().min(1),
  spaceType: z.enum(SPACE_TYPES),
  studentCapacity: z.number().int().min(0).nullable().optional(),
  areaSqm: z.number().min(0).nullable().optional(),
  // Exhaustive record: a stored room always carries a value (possibly
  // `unknown`) for every one of the 22 attributes (data-model.md §2.4).
  attributes: z.record(z.enum(ROOM_ATTRIBUTE_KEYS), roomAttributeValueSchema),
  peripheralsSummary: peripheralsSummarySchema,
  mapPosition: mapPositionSchema.optional(),
  ...archiveFields,
  ...provenanceFields,
});
export type Space = z.infer<typeof spaceSchema>;

// Uploaded file registry entry (data-model.md §2.9). The unguessable fileId
// is the only identifier ever exposed in /api/files/:fileId URLs.
export const storedFileSchema = z.object({
  id: objectId.optional(),
  fileId: z.string().min(1),
  originalName: z.string().min(1),
  storageRelativePath: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().min(0),
  sha256: z.string().min(1),
  uploadedById: objectId,
  category: z.enum(['floor_plan', 'engineering_doc', 'inspection_photo']),
  clientPhotoId: z.string().optional(),
  clientOperationId: z.string().optional(),
  linkedEntityType: z
    .enum(['floor_plan', 'engineering_doc', 'inspection', 'obstacle'])
    .nullable()
    .optional(),
  linkedEntityId: z.string().optional(),
  isOrphanCandidate: z.boolean(),
  createdAt: z.coerce.date().optional(),
});
export type StoredFile = z.infer<typeof storedFileSchema>;

export const floorPlanCustomMarkerSchema = z.object({
  markerId: z.string().min(1),
  labelAr: z.string().min(1),
  pageNumber: z.number().int().min(1),
  xPercent: z.number().min(0).max(100),
  yPercent: z.number().min(0).max(100),
});

export const pageDimensionSchema = z.object({
  pageNumber: z.number().int().min(1),
  widthPx: z.number().int().min(1),
  heightPx: z.number().int().min(1),
  rotationDeg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
});

export const floorPlanSchema = z.object({
  id: objectId.optional(),
  scope: z.enum(['campus', 'floor']),
  buildingId: objectId.optional(),
  floorId: objectId.optional(),
  titleAr: z.string().min(1),
  currentVersion: z.number().int().min(1),
  fileId: z.string().min(1),
  fileKind: z.enum(['image', 'pdf']),
  pageCount: z.number().int().min(1),
  pageDimensions: z.array(pageDimensionSchema),
  versions: z.array(
    z.object({
      version: z.number().int().min(1),
      fileId: z.string().min(1),
      uploadedById: objectId,
      uploadedAt: z.coerce.date(),
      notes: z.string().optional(),
    }),
  ),
  customMarkers: z.array(floorPlanCustomMarkerSchema),
  ...provenanceFields,
});
export type FloorPlan = z.infer<typeof floorPlanSchema>;

// ---------------------------------------------------------------------------
// Spatial hierarchy writes & read models (contracts/rest-api.md §2, Phase 4).
// ---------------------------------------------------------------------------

export const createBuildingSchema = z.object({
  code: z.string().trim().min(1),
  nameAr: z.string().trim().min(1),
  nameEn: z.string().trim().default(''),
  facultyAr: z.string().trim().default(''),
  isOutdoorZone: z.boolean().default(false),
  fiberConnectivity: z
    .enum(['dual_path', 'single_path', 'not_connected'])
    .default('not_connected'),
  mdfCount: z.number().int().min(0).default(0),
  sortOrder: z.number().int().default(0),
  // Floors created together with the building; when omitted the server
  // creates the full canonical level set (البدروم .. السطح).
  floorLevels: z.array(z.enum(FLOOR_LEVELS)).optional(),
});
export type CreateBuildingRequest = z.infer<typeof createBuildingSchema>;

export const updateBuildingSchema = z
  .object({
    nameAr: z.string().trim().min(1),
    nameEn: z.string().trim(),
    facultyAr: z.string().trim(),
    isOutdoorZone: z.boolean(),
    fiberConnectivity: z.enum(['dual_path', 'single_path', 'not_connected']),
    mdfCount: z.number().int().min(0),
    sortOrder: z.number().int(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateBuildingRequest = z.infer<typeof updateBuildingSchema>;

export const archiveToggleSchema = z.object({ isArchived: z.boolean() });
export type ArchiveToggleRequest = z.infer<typeof archiveToggleSchema>;

export const createFloorSchema = z.object({
  level: z.enum(FLOOR_LEVELS),
  labelAr: z.string().trim().min(1).optional(),
  hasIdf: z.boolean().default(false),
});
export type CreateFloorRequest = z.infer<typeof createFloorSchema>;

// Per-attribute rollup shared by the building list and the spaces rollups:
// `roomsLackingWifi` counts ONLY `not_installed` cells — `unknown` survey
// blanks are never negative gaps (FR-008, research §4.3 rule 1).
export interface BuildingReadinessRollup {
  totalSpaces: number;
  smartClassroomsCount: number;
  roomsWithInactiveElectronicDoors: number;
  roomsLackingWifi: number;
  labPcTotal: number;
  officePcTotal: number;
  zeroThinClientTotal: number;
}

export interface BuildingHandoverProgress {
  totalPoints: number;
  passedPoints: number;
  completionPercentage: number | null;
}

export type BuildingListItem = Building & {
  floorCount: number;
  readiness: BuildingReadinessRollup;
  handoverProgress: BuildingHandoverProgress;
};

const spaceAttributesPatchSchema = z.partialRecord(
  z.enum(ROOM_ATTRIBUTE_KEYS),
  roomAttributeValueSchema,
);

export const createSpaceSchema = z.object({
  buildingId: objectId,
  floorId: objectId,
  code: z.string().trim().min(1),
  rawCode: z.string().trim().optional(),
  nameAr: z.string().trim().min(1),
  spaceType: z.enum(SPACE_TYPES),
  studentCapacity: z.number().int().min(0).nullable().optional(),
  areaSqm: z.number().min(0).nullable().optional(),
  attributes: spaceAttributesPatchSchema.optional(),
  peripheralsSummary: peripheralsSummarySchema.optional(),
  mapPosition: mapPositionSchema.optional(),
});
export type CreateSpaceRequest = z.infer<typeof createSpaceSchema>;

export const updateSpaceSchema = z
  .object({
    nameAr: z.string().trim().min(1),
    spaceType: z.enum(SPACE_TYPES),
    studentCapacity: z.number().int().min(0).nullable(),
    areaSqm: z.number().min(0).nullable(),
    floorId: objectId,
    attributes: spaceAttributesPatchSchema,
    peripheralsSummary: peripheralsSummarySchema,
    mapPosition: mapPositionSchema,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateSpaceRequest = z.infer<typeof updateSpaceSchema>;

// List rows ship attribute STATES only: the full 22-attribute profile
// (quantity/sizeInches/specNote/rawText, ~1–2 KB/row) is detail/edit data
// and the list reads exactly one badge state per row (second-pass audit).
export type SpaceListItem = Omit<
  Space,
  'attributes' | 'peripheralsSummary' | 'rawCode' | 'mapPosition'
> & {
  attributes: Record<RoomAttributeKey, { state: RoomAttributeState }>;
  buildingCode: string;
  floorLabelAr: string;
};

export interface SpaceLinkedHandoverPoint {
  id: string;
  code: string;
  titleAr: string;
  status: InspectionStatus;
  systemId: string;
}

export type SpaceDetail = Space & {
  buildingCode: string;
  floorLabelAr: string;
  buildingNameAr: string;
  floorLevel: FloorLevel;
  linkedHandoverPoints: SpaceLinkedHandoverPoint[];
  auditTimeline: AuditEntry[];
};

// GET /api/spaces/rollups read model: per-building rows plus campus totals.
// `wifiUnknownCount` is reported for transparency but is NOT a gap — only
// `wifiMissingCount` (explicit `not_installed`) counts against readiness.
export interface SpaceAttributeGap {
  attributeKey: RoomAttributeKey;
  missingCount: number;
  inactiveCount: number;
}

export interface SpaceRollupTotals {
  totalSpaces: number;
  smartClassroomsCount: number;
  interactiveScreensTotal: number;
  labPcTotal: number;
  officePcTotal: number;
  zeroThinClientTotal: number;
  subRackCount: number;
  inactiveElectronicDoorsCount: number;
  wifiMissingCount: number;
  wifiUnknownCount: number;
}

export type BuildingSpaceRollup = SpaceRollupTotals & {
  buildingId: string;
  buildingCode: string;
  buildingNameAr: string;
};

export interface SpacesRollupsResponse {
  buildings: BuildingSpaceRollup[];
  campus: SpaceRollupTotals;
}

// POST /api/spaces/import-excel result (contract §2): shifted or malformed
// rows are skipped loudly with Arabic row-number errors — never realigned
// silently (the A218 realignment is a seed-only canonical override).
export interface SpaceImportRowError {
  rowNumber: number;
  code: string | null;
  messageAr: string;
}

export interface SpaceImportResult {
  upsertedCount: number;
  skippedUserModifiedCount: number;
  warnings: string[];
  rowErrors: SpaceImportRowError[];
}

export const engineeringDocumentSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  titleAr: z.string().min(1),
  docType: z.enum([
    'as_built',
    'cad_dwg',
    'manual_cert',
    'cable_test_otdr_fluke',
    'license',
    'handover_protocol',
  ]),
  fileBadge: z.enum(['PDF', 'DWG', 'DXF', 'XLSX', 'OTHER']),
  buildingId: objectId.optional(),
  systemId: objectId.optional(),
  vendorId: objectId.optional(),
  currentVersion: z.number().int().min(1),
  currentFileId: z.string().min(1),
  versions: z.array(
    z.object({
      version: z.number().int().min(1),
      fileId: z.string().min(1),
      sizeBytes: z.number().int().min(0),
      uploadedById: objectId,
      uploadedAt: z.coerce.date(),
      changeNote: z.string().optional(),
    }),
  ),
  ...provenanceFields,
});
export type EngineeringDocument = z.infer<typeof engineeringDocumentSchema>;

// ---------------------------------------------------------------------------
// Floor Plans & Documents Hub read/write models (contracts/rest-api.md §2,
// Phase 5). Version views enrich the stored version rows with the original
// file name and size resolved from the StoredFile registry so the hub can
// label downloads without a second request per version.
// ---------------------------------------------------------------------------

export interface FloorPlanVersionView {
  version: number;
  fileId: string;
  originalName: string;
  sizeBytes: number;
  uploadedById: string;
  uploadedAt: Date;
  notes?: string;
}

export type FloorPlanView = Omit<FloorPlan, 'versions'> & {
  versions: FloorPlanVersionView[];
};

// One anchored pin on a plan page. Coordinates are percentages of THAT
// page's own normalized dimensions (research §6) and survive plan revisions
// unchanged (Clarification 3) because they live on the linked entities and
// on the plan's customMarkers — never on the plan file itself.
export type PlanMarker = (
  | {
      kind: 'space';
      id: string;
      code: string;
      nameAr: string;
      spaceType: SpaceType;
    }
  | {
      kind: 'equipment';
      id: string;
      itemCode: string;
      description: string;
      status: EquipmentStatus;
      systemId: string;
      systemShortToken: string;
    }
  | {
      kind: 'handover_point';
      id: string;
      code: string;
      titleAr: string;
      status: InspectionStatus;
      systemId: string;
      systemShortToken: string;
      activeObstacleCount: number;
    }
  | { kind: 'custom'; markerId: string; labelAr: string }
) & { pageNumber: number; xPercent: number; yPercent: number };

export type FloorPlanDetail = FloorPlanView & { markers: PlanMarker[] };

export const planMarkerUpdateSchema = z.object({
  kind: z.enum(['space', 'equipment', 'handover_point', 'custom']),
  // Entity ObjectId for space/equipment/handover_point; the custom marker's
  // markerId for kind 'custom'.
  id: z.string().min(1),
  pageNumber: z.number().int().min(1),
  xPercent: z.number().min(0).max(100),
  yPercent: z.number().min(0).max(100),
});
export type PlanMarkerUpdate = z.infer<typeof planMarkerUpdateSchema>;

export const updatePlanMarkersSchema = z.object({
  updates: z.array(planMarkerUpdateSchema).min(1).max(200),
});
export type UpdatePlanMarkersRequest = z.infer<typeof updatePlanMarkersSchema>;

export const createCustomMarkerSchema = z.object({
  labelAr: z.string().trim().min(1),
  pageNumber: z.number().int().min(1),
  xPercent: z.number().min(0).max(100),
  yPercent: z.number().min(0).max(100),
});
export type CreateCustomMarkerRequest = z.infer<typeof createCustomMarkerSchema>;

export interface EngineeringDocumentVersionView {
  version: number;
  fileId: string;
  originalName: string;
  sizeBytes: number;
  uploadedById: string;
  uploadedAt: Date;
  changeNote?: string;
}

export type EngineeringDocumentView = Omit<EngineeringDocument, 'versions'> & {
  versions: EngineeringDocumentVersionView[];
  buildingNameAr?: string;
  systemNameAr?: string;
  systemShortToken?: string;
  vendorNameAr?: string;
};
