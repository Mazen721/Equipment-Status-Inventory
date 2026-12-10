import { z } from 'zod';
import {
  READINESS_LIVE_METRIC_KEYS,
  READINESS_RESPONSES,
  READINESS_SUB_TABLE_CODES,
  type ReadinessLiveMetricKey,
  type ReadinessSubTableCode,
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

// Slim read DTO: id/sectionTitleEn/sortOrder stay in the DB (items are
// keyed and patched by code; English section titles ride sectionScores).
export const readinessItemSchema = z.object({
  code: z.string().min(1),
  sectionNumber: z.number().int().min(1).max(6),
  sectionTitleAr: z.string().min(1),
  // Storage identity: exactly 20 sub-tables (2.C_D merged) — index 21+ can
  // never exist (data-model.md §2.10).
  subTableIndex: z.number().int().min(1).max(20),
  subTableCode: z.enum(READINESS_SUB_TABLE_CODES),
  subTableTitle: z.string().optional(),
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

// ---------------------------------------------------------------------------
// Phase 8 write contracts (contracts/rest-api.md §5). All readiness mutations
// are admin-only; the verdict (`response`) and the reported metric
// (`observedValueText`) are independent fields and are patched independently
// — the split fixed by research §4.6 at seed time applies at edit time too.
// ---------------------------------------------------------------------------

export const updateReadinessAssessmentSchema = z
  .object({
    universityInfo: readinessAssessmentSchema.shape.universityInfo.partial().optional(),
    generalNotes: readinessAssessmentSchema.shape.generalNotes.partial().optional(),
    signOff: readinessAssessmentSchema.shape.signOff.partial().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateReadinessAssessmentRequest = z.infer<typeof updateReadinessAssessmentSchema>;

export const readinessRemediationActionSchema = z.object({
  description: z.string().optional(),
  ownerType: z.enum(['user', 'vendor']).optional(),
  ownerUserId: objectId.nullable().optional(),
  ownerVendorId: objectId.nullable().optional(),
  targetDate: z.coerce.date().nullable().optional(),
  status: z.enum(['open', 'in_progress', 'done']).optional(),
});
export type ReadinessRemediationActionInput = z.infer<typeof readinessRemediationActionSchema>;

export const updateReadinessItemSchema = z
  .object({
    response: z.enum(READINESS_RESPONSES).optional(),
    observedValueText: z.string().optional(),
    notes: z.string().optional(),
    evidenceDocumentIds: z.array(objectId).optional(),
    remediationAction: readinessRemediationActionSchema.optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'يجب إرسال حقل واحد على الأقل للتعديل',
  });
export type UpdateReadinessItemRequest = z.infer<typeof updateReadinessItemSchema>;

export const archiveReadinessItemSchema = z.object({
  isArchived: z.boolean(),
});
export type ArchiveReadinessItemRequest = z.infer<typeof archiveReadinessItemSchema>;

// ---------------------------------------------------------------------------
// GET /api/readiness payload (contracts/rest-api.md §5). Live metric values
// are computed at read time across non-archived inventory and are NEVER
// written back over `observedValueText` (data-model.md §2.10).
// ---------------------------------------------------------------------------

export type ReadinessLiveMetrics = Record<ReadinessLiveMetricKey, number | null>;

export interface ReadinessEvidenceDocument {
  id: string;
  code: string;
  titleAr: string;
  fileBadge: string;
  currentFileId: string;
}

export interface ReadinessItemView extends ReadinessItem {
  liveValue: number | null;
  evidenceDocuments: ReadinessEvidenceDocument[];
}

export interface ReadinessScoreBucket {
  totalItems: number;
  yesCount: number;
  partiallyCount: number;
  noCount: number;
  naCount: number;
  unansweredCount: number;
  /** (yes + 0.5 × partially) / applicable (na excluded); null when no applicable items. */
  scorePercentage: number | null;
  /** Gap items: answered `no` or `partially`. */
  gapCount: number;
}

export interface ReadinessSectionScore extends ReadinessScoreBucket {
  sectionNumber: number;
  sectionTitleAr: string;
  sectionTitleEn: string;
}

export interface ReadinessSubTableScore extends ReadinessScoreBucket {
  sectionNumber: number;
  subTableIndex: number;
  subTableCode: ReadinessSubTableCode;
  subTableTitle: string;
}

export interface ReadinessOverviewResponse {
  assessment: ReadinessAssessment | null;
  items: ReadinessItemView[];
  sectionScores: ReadinessSectionScore[];
  subTableScores: ReadinessSubTableScore[];
  totals: ReadinessScoreBucket;
}

