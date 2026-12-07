import { z } from 'zod';
import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  SYSTEM_DOMAIN_GROUPS,
  type EquipmentStatus,
  type MohesrEquipmentCategory,
} from '../enums.js';
import { archiveFields, mapPositionSchema, provenanceFields } from './campus.schema.js';

const objectId = z.string().min(1);

export const systemCategorySchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  nameAr: z.string().min(1),
  shortToken: z.string().min(1),
  domainGroup: z.enum(SYSTEM_DOMAIN_GROUPS),
  showInProgressMatrix: z.boolean(),
  isActive: z.boolean(),
  ...provenanceFields,
});
export type SystemCategory = z.infer<typeof systemCategorySchema>;

// Data-center readiness row (MOHESR Section A, data-model.md §2.6). hasIssue
// follows the verbatim rule: status in {not_delivered,
// delivered_not_installed, partially_operating} OR notesFlagBlocker.
export const dcReadinessItemSchema = z.object({
  id: objectId.optional(),
  systemKey: z.string().min(1),
  nameEn: z.string().min(1),
  nameAr: z.string().min(1),
  description: z.string(),
  status: z.enum(EQUIPMENT_STATUSES),
  rawSourceStatus: z.string().optional(),
  hasIssue: z.boolean(),
  notesFlagBlocker: z.boolean(),
  responsibleVendorId: objectId.nullable().optional(),
  expectedDate: z.coerce.date().nullable().optional(),
  rawExpectedDateNote: z.string().optional(),
  notes: z.string(),
  ...provenanceFields,
});
export type DcReadinessItem = z.infer<typeof dcReadinessItemSchema>;

export const equipmentItemSchema = z.object({
  id: objectId.optional(),
  seedKey: z.string().min(1),
  itemCode: z.string().min(1),
  mohesrCategory: z.enum(MOHESR_EQUIPMENT_CATEGORIES),
  buildingId: objectId,
  floorId: objectId.optional(),
  spaceId: objectId.optional(),
  mapPosition: mapPositionSchema.optional(),
  systemId: objectId,
  description: z.string().min(1),
  quantity: z.number().int().min(1),
  rackTotalU: z.number().int().min(0).optional(),
  rackFreeU: z.number().int().min(0).optional(),
  proposedDeliveryDate: z.coerce.date().nullable().optional(),
  currentExpectedDate: z.coerce.date().nullable().optional(),
  warrantyOrLicenseExpiry: z.coerce.date().nullable().optional(),
  status: z.enum(EQUIPMENT_STATUSES),
  rawSourceStatus: z.string().optional(),
  responsibleVendorId: objectId.optional(),
  notes: z.string().optional(),
  // Derived at read time from warrantyOrLicenseExpiry — an overlay badge,
  // never a stored status (DESIGN.md §9.3).
  isLicenseExpired: z.boolean().optional(),
  ...archiveFields,
  ...provenanceFields,
});
export type EquipmentItem = z.infer<typeof equipmentItemSchema>;

// ---------------------------------------------------------------------------
// Systems Registry & Equipment writes (contracts/rest-api.md §3, Phase 6).
// ---------------------------------------------------------------------------

export const createSystemSchema = z.object({
  code: z.string().trim().min(1),
  nameAr: z.string().trim().min(1),
  shortToken: z.string().trim().min(1),
  domainGroup: z.enum(SYSTEM_DOMAIN_GROUPS),
  showInProgressMatrix: z.boolean().default(false),
  isActive: z.boolean().default(true),
});
export type CreateSystemRequest = z.infer<typeof createSystemSchema>;

export const updateSystemSchema = z
  .object({
    nameAr: z.string().trim().min(1),
    shortToken: z.string().trim().min(1),
    domainGroup: z.enum(SYSTEM_DOMAIN_GROUPS),
    showInProgressMatrix: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateSystemRequest = z.infer<typeof updateSystemSchema>;

export const updateDcReadinessSchema = z
  .object({
    status: z.enum(EQUIPMENT_STATUSES),
    notesFlagBlocker: z.boolean(),
    responsibleVendorId: objectId.nullable(),
    expectedDate: z.coerce.date().nullable(),
    notes: z.string(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateDcReadinessRequest = z.infer<typeof updateDcReadinessSchema>;

const equipmentItemFields = {
  mohesrCategory: z.enum(MOHESR_EQUIPMENT_CATEGORIES),
  buildingId: objectId,
  floorId: objectId,
  spaceId: objectId,
  systemId: objectId,
  description: z.string().trim().min(1),
  quantity: z.number().int().min(1),
  rackTotalU: z.number().int().min(0),
  rackFreeU: z.number().int().min(0),
  proposedDeliveryDate: z.coerce.date().nullable(),
  currentExpectedDate: z.coerce.date().nullable(),
  warrantyOrLicenseExpiry: z.coerce.date().nullable(),
  status: z.enum(EQUIPMENT_STATUSES),
  responsibleVendorId: objectId.nullable(),
  notes: z.string(),
  mapPosition: mapPositionSchema,
};

export const createEquipmentItemSchema = z.object({
  itemCode: z.string().trim().min(1).optional(),
  mohesrCategory: equipmentItemFields.mohesrCategory,
  buildingId: equipmentItemFields.buildingId,
  floorId: equipmentItemFields.floorId.optional(),
  spaceId: equipmentItemFields.spaceId.optional(),
  systemId: equipmentItemFields.systemId,
  description: equipmentItemFields.description,
  quantity: equipmentItemFields.quantity,
  rackTotalU: equipmentItemFields.rackTotalU.optional(),
  rackFreeU: equipmentItemFields.rackFreeU.optional(),
  proposedDeliveryDate: equipmentItemFields.proposedDeliveryDate.optional(),
  currentExpectedDate: equipmentItemFields.currentExpectedDate.optional(),
  warrantyOrLicenseExpiry: equipmentItemFields.warrantyOrLicenseExpiry.optional(),
  status: equipmentItemFields.status,
  responsibleVendorId: equipmentItemFields.responsibleVendorId.optional(),
  notes: equipmentItemFields.notes.default(''),
  mapPosition: equipmentItemFields.mapPosition.optional(),
});
export type CreateEquipmentItemRequest = z.infer<typeof createEquipmentItemSchema>;

export const updateEquipmentItemSchema = z
  .object(equipmentItemFields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateEquipmentItemRequest = z.infer<typeof updateEquipmentItemSchema>;

// ---------------------------------------------------------------------------
// Category × Status Summary (FR-014, contracts/rest-api.md §3). The matrix
// counts ONLY the 5 stored operational statuses; expired licences surface
// as a separate overlay number computed in the requested mode.
// ---------------------------------------------------------------------------

export type EquipmentSummaryMode = 'items' | 'units';

export interface EquipmentLicenseAlert {
  id: string;
  itemCode: string;
  description: string;
  warrantyOrLicenseExpiry: string;
  daysRemaining: number;
}

export interface EquipmentSummary {
  mode: EquipmentSummaryMode;
  matrix: Record<MohesrEquipmentCategory, Record<EquipmentStatus, number>>;
  categoryTotals: Record<MohesrEquipmentCategory, number>;
  statusTotals: Record<EquipmentStatus, number>;
  grandTotal: number;
  expiredLicensesOverlay: number;
  sectionA: { totalSystems: number; issuesCount: number };
  universityProfile: {
    universityName?: string;
    universityType?: string;
    assessmentDate?: string;
  } | null;
  expiringLicenses: EquipmentLicenseAlert[];
}

// Bulk .xlsx import outcome (mirrors SpaceImportResult): rows that fail the
// loud row-shape validation land in rowErrors with their exact sheet row
// number; records a user already edited are never overwritten.
export interface EquipmentImportRowError {
  rowNumber: number;
  messageAr: string;
}

export interface EquipmentImportResult {
  createdCount: number;
  updatedCount: number;
  skippedUserModifiedCount: number;
  dcUpdatedCount: number;
  dcSkippedUserModifiedCount: number;
  warnings: string[];
  rowErrors: EquipmentImportRowError[];
}
