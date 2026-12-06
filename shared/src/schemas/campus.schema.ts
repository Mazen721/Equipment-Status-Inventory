import { z } from 'zod';
import {
  FLOOR_LEVELS,
  ROOM_ATTRIBUTE_KEYS,
  ROOM_ATTRIBUTE_STATES,
  SPACE_TYPES,
} from '../enums.js';

const objectId = z.string().min(1);

// data-model.md §1.4 mixins, spread into the collections they apply to.
export const provenanceFields = {
  seededFromSource: z.boolean().optional(),
  userModifiedAt: z.coerce.date().nullable().optional(),
};
export const archiveFields = {
  isArchived: z.boolean().optional(),
  archivedAt: z.coerce.date().nullable().optional(),
  archivedById: objectId.optional(),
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
