import { Schema, model, type Types } from 'mongoose';
import {
  seedProvenanceSchemaFields,
  type SeedProvenanceFields,
} from './mixins.js';

// data-model.md §2.10 — MOHESR V2 assessment header (singleton): the 15
// University Info fields, 4 General Notes lists, and sign-off.
export interface UniversityInfo {
  universityName: string;
  universityType: string;
  assessmentDate: string;
  assessorNameTitle: string;
  facultiesOnCampus: string;
  facultiesOffCampus: string;
  totalDepartmentsUnits: string;
  buildingsMainCampus: string;
  buildingsOffCampus: string;
  enrolledStudents: string;
  academicStaffCount: string;
  administrativeStaffCount: string;
  itContactNameTitle: string;
  itContactPhone: string;
  itContactEmail: string;
}

export interface ReadinessGeneralNotes {
  strengths: string[];
  gapsRisks: string[];
  priorityActions: string[];
  additionalComments: string[];
}

export interface ReadinessSignOff {
  assessedByName?: string;
  assessedDate?: string;
}

export interface ReadinessAssessmentDocument extends SeedProvenanceFields {
  _id: Types.ObjectId;
  universityInfo: UniversityInfo;
  generalNotes: ReadinessGeneralNotes;
  signOff: ReadinessSignOff;
  createdAt: Date;
  updatedAt: Date;
}

const universityInfoSchema = new Schema<UniversityInfo>(
  {
    universityName: { type: String, default: '' },
    universityType: { type: String, default: '' },
    assessmentDate: { type: String, default: '' },
    assessorNameTitle: { type: String, default: '' },
    facultiesOnCampus: { type: String, default: '' },
    facultiesOffCampus: { type: String, default: '' },
    totalDepartmentsUnits: { type: String, default: '' },
    buildingsMainCampus: { type: String, default: '' },
    buildingsOffCampus: { type: String, default: '' },
    enrolledStudents: { type: String, default: '' },
    academicStaffCount: { type: String, default: '' },
    administrativeStaffCount: { type: String, default: '' },
    itContactNameTitle: { type: String, default: '' },
    itContactPhone: { type: String, default: '' },
    itContactEmail: { type: String, default: '' },
  },
  { _id: false },
);

const generalNotesSchema = new Schema<ReadinessGeneralNotes>(
  {
    strengths: { type: [String], default: [] },
    gapsRisks: { type: [String], default: [] },
    priorityActions: { type: [String], default: [] },
    additionalComments: { type: [String], default: [] },
  },
  { _id: false },
);

const signOffSchema = new Schema<ReadinessSignOff>(
  {
    assessedByName: { type: String },
    assessedDate: { type: String },
  },
  { _id: false },
);

const readinessAssessmentSchema = new Schema<ReadinessAssessmentDocument>(
  {
    universityInfo: { type: universityInfoSchema, required: true, default: () => ({}) },
    generalNotes: { type: generalNotesSchema, required: true, default: () => ({}) },
    signOff: { type: signOffSchema, default: () => ({}) },
    ...seedProvenanceSchemaFields,
  },
  { timestamps: true },
);

export const ReadinessAssessmentModel = model<ReadinessAssessmentDocument>(
  'ReadinessAssessment',
  readinessAssessmentSchema,
);
