import { z } from 'zod';
import {
  READINESS_LIVE_METRIC_KEYS,
  READINESS_RESPONSES,
  READINESS_SUB_TABLE_CODES,
} from '../enums.js';
import { archiveFields, provenanceFields } from './campus.schema.js';

const objectId = z.string().min(1);

// Singleton MOHESR assessment header (data-model.md §2.10): the official
// template's 15 University Information fields, 4 General Notes lists, and
// the sign-off block.
export const readinessAssessmentSchema = z.object({
  id: objectId.optional(),
  universityInfo: z.object({
    universityName: z.string().optional(),
    universityType: z.string().optional(),
    assessmentDate: z.string().optional(),
    assessorNameTitle: z.string().optional(),
    facultiesOnCampus: z.string().optional(),
    facultiesOffCampus: z.string().optional(),
    totalDepartmentsUnits: z.string().optional(),
    buildingsMainCampus: z.string().optional(),
    buildingsOffCampus: z.string().optional(),
    enrolledStudents: z.string().optional(),
    academicStaffCount: z.string().optional(),
    administrativeStaffCount: z.string().optional(),
    itContactNameTitle: z.string().optional(),
    itContactPhone: z.string().optional(),
    itContactEmail: z.string().optional(),
  }),
  generalNotes: z.object({
    strengths: z.array(z.string()),
    gapsRisks: z.array(z.string()),
    priorityActions: z.array(z.string()),
    additionalComments: z.array(z.string()),
  }),
  signOff: z.object({
    assessedByName: z.string().optional(),
    assessedDate: z.string().optional(),
  }),
  ...provenanceFields,
});
export type ReadinessAssessment = z.infer<typeof readinessAssessmentSchema>;

export const readinessItemSchema = z.object({
  id: objectId.optional(),
  code: z.string().min(1),
  sectionNumber: z.number().int().min(1).max(6),
  sectionTitleEn: z.string().min(1),
  sectionTitleAr: z.string().min(1),
  // Storage identity: exactly 20 sub-tables (2.C_D merged) — index 21+ can
  // never exist (data-model.md §2.10).
  subTableIndex: z.number().int().min(1).max(20),
  subTableCode: z.enum(READINESS_SUB_TABLE_CODES),
  subTableTitle: z.string().optional(),
  sortOrder: z.number().int().min(1),
  promptEn: z.string().min(1),
  promptAr: z.string().optional(),
  referenceBenchmarkEn: z.string().optional(),
  referenceBenchmarkAr: z.string().optional(),
  response: z.enum(READINESS_RESPONSES),
  observedValueText: z.string().optional(),
  liveMetricKey: z.enum(READINESS_LIVE_METRIC_KEYS).nullable().optional(),
  notes: z.string().optional(),
  evidenceDocumentIds: z.array(objectId),
  remediationAction: z
    .object({
      description: z.string().optional(),
      ownerType: z.enum(['user', 'vendor']).optional(),
      ownerUserId: objectId.optional(),
      ownerVendorId: objectId.optional(),
      targetDate: z.coerce.date().optional(),
      status: z.enum(['open', 'in_progress', 'done']).optional(),
    })
    .optional(),
  ...archiveFields,
  ...provenanceFields,
});
export type ReadinessItem = z.infer<typeof readinessItemSchema>;
