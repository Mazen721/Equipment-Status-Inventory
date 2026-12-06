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
