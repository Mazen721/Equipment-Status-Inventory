import { z } from 'zod';
import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  SYSTEM_DOMAIN_GROUPS,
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
