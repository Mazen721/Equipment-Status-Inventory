import { z } from 'zod';
import { USER_ROLES } from '../enums.js';

export const userRoleSchema = z.enum(USER_ROLES);

// Public user shape returned by the API (data-model.md §2.1). passwordHash
// is deliberately absent: it must never appear in any client-bound payload.
export const userDTOSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  username: z.string().min(1),
  fullNameAr: z.string().min(1),
  titleAr: z.string(),
  role: userRoleSchema,
  phone: z.string().optional(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type UserDTO = z.infer<typeof userDTOSchema>;

// Minimal directory shape for assignment dropdowns: never carries contact
// details or account flags (data-model.md §2.1).
export const userDirectoryItemDTOSchema = z.object({
  id: z.string().min(1),
  fullNameAr: z.string().min(1),
  role: userRoleSchema,
});
export type UserDirectoryItemDTO = z.infer<typeof userDirectoryItemDTOSchema>;

// Login accepts an email OR a username (contracts/rest-api.md §1:
// `{ identifier, password }`).
export const loginRequestSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>;

// Demo login (showcase only): the client sends just the role whose seeded
// demo account should be signed in. The endpoint exists solely when the
// server runs with ENABLE_DEMO_LOGIN=true (404 otherwise).
export const demoLoginRequestSchema = z.object({
  role: userRoleSchema,
});
export type DemoLoginRequest = z.infer<typeof demoLoginRequestSchema>;

// Contractor directory entry (data-model.md §2.2) — reference data only,
// contractors never log in.
export const vendorSchema = z.object({
  id: z.string().min(1).optional(),
  code: z.string().min(1),
  name: z.string().min(1),
  assignedSystemCodes: z.array(z.string().min(1)),
  contactEngineerName: z.string(),
  phone: z.string(),
  email: z.string().email(),
  contractReference: z.string().optional(),
  isActive: z.boolean(),
  seededFromSource: z.boolean().optional(),
  userModifiedAt: z.coerce.date().nullable().optional(),
});
export type Vendor = z.infer<typeof vendorSchema>;

// Admin staff management (contracts/rest-api.md §1): creation always starts
// from an admin-set temporary password, so the account is born with
// mustChangePassword=true server-side (FR-001 forced first-login change).
export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  username: z.string().trim().toLowerCase().min(3),
  password: z.string().min(8),
  fullNameAr: z.string().trim().min(1),
  titleAr: z.string().trim().default(''),
  role: userRoleSchema,
  phone: z.string().trim().optional(),
});
export type CreateUserRequest = z.infer<typeof createUserSchema>;

// PATCH is deliberately narrow: identity fields (email, username) and the
// password are never editable through this contract.
export const updateUserSchema = z
  .object({
    fullNameAr: z.string().trim().min(1).optional(),
    titleAr: z.string().trim().optional(),
    role: userRoleSchema.optional(),
    phone: z.string().trim().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateUserRequest = z.infer<typeof updateUserSchema>;

// Contractor directory writes (contracts/rest-api.md §1). Contact fields are
// legitimately empty for seeded directory records, so email accepts ''.
const optionalEmail = z
  .string()
  .trim()
  .email()
  .or(z.literal(''));

export const createVendorSchema = z.object({
  code: z.string().trim().min(1),
  name: z.string().trim().min(1),
  assignedSystemCodes: z.array(z.string().trim().min(1)).default([]),
  contactEngineerName: z.string().trim().default(''),
  phone: z.string().trim().default(''),
  email: optionalEmail.default(''),
  contractReference: z.string().trim().optional(),
  isActive: z.boolean().default(true),
});
export type CreateVendorRequest = z.infer<typeof createVendorSchema>;

// The vendor `code` is the stable directory key the seed upserts by, so it is
// not editable through the API.
export const updateVendorSchema = createVendorSchema
  .omit({ code: true })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateVendorRequest = z.infer<typeof updateVendorSchema>;

// Directory read models (contracts/rest-api.md §1): the list carries linked
// counts; the detail carries the linked records themselves.
export interface VendorLinkedCounts {
  equipmentCount: number;
  handoverPointCount: number;
  openObstacleCount: number;
  closedObstacleCount: number;
}

export type VendorListItem = Vendor & VendorLinkedCounts;

export interface VendorEquipmentLink {
  id: string;
  itemCode: string;
  description: string;
  quantity: number;
  status: string;
  buildingId: string;
}

export interface VendorPointLink {
  id: string;
  code: string;
  titleAr: string;
  status: string;
  buildingId: string;
  systemId: string;
}

export interface VendorObstacleLink {
  id: string;
  code: string;
  categoryAr: string;
  descriptionAr: string;
  severity: string;
  status: string;
  isOverdue: boolean;
  targetDeadline: string;
  buildingId: string;
  systemId: string;
}

export interface VendorDetail extends Vendor {
  counts: VendorLinkedCounts;
  equipment: VendorEquipmentLink[];
  handoverPoints: VendorPointLink[];
  openObstacles: VendorObstacleLink[];
  closedObstacles: VendorObstacleLink[];
}
