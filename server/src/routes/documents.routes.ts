import { Router } from 'express';
import mongoose from 'mongoose';
import type { EngineeringDocumentView } from 'shared';
import { ulid } from 'ulid';
import { z } from 'zod';
import {
  requireAuth,
  requirePasswordChanged,
  requireRole,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { AppError, notFoundError } from '../middleware/error-handler.js';
import {
  handleDocumentUpload,
  persistUploadedFile,
  removePersistedFile,
} from '../middleware/upload.js';
import { BuildingModel } from '../models/building.model.js';
import {
  EngineeringDocumentModel,
  type EngineeringDocumentDocument,
  type EngineeringFileBadge,
} from '../models/engineering-document.model.js';
import { StoredFileModel, type StoredFileDocument } from '../models/stored-file.model.js';
import { SystemCategoryModel } from '../models/system-category.model.js';
import { VendorModel } from '../models/vendor.model.js';
import { runAudited, type AuditActor } from '../services/audit.service.js';

export const documentsRouter = Router();

const DOCUMENT_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'image/vnd.dwg',
  'image/vnd.dxf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const BADGE_BY_MIME: Record<string, EngineeringFileBadge> = {
  'application/pdf': 'PDF',
  'image/vnd.dwg': 'DWG',
  'image/vnd.dxf': 'DXF',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
};

const documentFormSchema = z.object({
  code: z.string().trim().optional(),
  titleAr: z.string().trim().min(1),
  docType: z.enum([
    'as_built',
    'cad_dwg',
    'manual_cert',
    'cable_test_otdr_fluke',
    'license',
    'handover_protocol',
  ]),
  buildingId: z.string().trim().optional(),
  systemId: z.string().trim().optional(),
  vendorId: z.string().trim().optional(),
  changeNote: z.string().trim().optional(),
});

const documentListQuerySchema = z.object({
  buildingId: z.string().trim().optional(),
  systemId: z.string().trim().optional(),
  docType: documentFormSchema.shape.docType.optional(),
  search: z.string().trim().optional(),
});

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

async function assertReferenceExists(
  model: typeof BuildingModel | typeof SystemCategoryModel | typeof VendorModel,
  id: string | undefined,
  messageAr: string,
): Promise<void> {
  if (id == null || id === '') return;
  if (!mongoose.isValidObjectId(id)) throw new AppError(422, 'VALIDATION_ERROR', messageAr);
  if ((await model.exists({ _id: id })) == null) throw notFoundError(messageAr);
}

async function toDocumentView(
  document: EngineeringDocumentDocument,
): Promise<EngineeringDocumentView> {
  const fileIds = document.versions.map((version) => version.fileId);
  const files =
    fileIds.length > 0
      ? await StoredFileModel.find({ fileId: { $in: fileIds } })
          .select('fileId originalName')
          .lean()
      : [];
  const nameByFileId = new Map(files.map((file) => [file.fileId, file.originalName]));
  const [building, system, vendor] = await Promise.all([
    document.buildingId != null
      ? BuildingModel.findById(document.buildingId).select('nameAr').lean()
      : null,
    document.systemId != null
      ? SystemCategoryModel.findById(document.systemId).select('nameAr shortToken').lean()
      : null,
    document.vendorId != null ? VendorModel.findById(document.vendorId).select('name').lean() : null,
  ]);
  return {
    id: document._id.toString(),
    code: document.code,
    titleAr: document.titleAr,
    docType: document.docType,
    fileBadge: document.fileBadge,
    buildingId: document.buildingId?.toString(),
    systemId: document.systemId?.toString(),
    vendorId: document.vendorId?.toString(),
    currentVersion: document.currentVersion,
    currentFileId: document.currentFileId,
    versions: document.versions.map((version) => ({
      version: version.version,
      fileId: version.fileId,
      originalName: nameByFileId.get(version.fileId) ?? version.fileId,
      sizeBytes: version.sizeBytes,
      uploadedById: version.uploadedById.toString(),
      uploadedAt: version.uploadedAt,
      changeNote: version.changeNote,
    })),
    seededFromSource: document.seededFromSource,
    userModifiedAt: document.userModifiedAt,
    buildingNameAr: building?.nameAr,
    systemNameAr: system?.nameAr,
    systemShortToken: system?.shortToken,
    vendorNameAr: vendor?.name,
  };
}

/**
 * Batched list variant of toDocumentView: the per-document version issued
 * up to 4 queries PER document (files + building + system + vendor), so a
 * 100-document hub cost ~400 queries. This loads each relation once.
 */
async function toDocumentViews(
  documents: EngineeringDocumentDocument[],
): Promise<EngineeringDocumentView[]> {
  const fileIds = [...new Set(documents.flatMap((d) => d.versions.map((v) => v.fileId)))];
  const buildingIds = [...new Set(documents.flatMap((d) => (d.buildingId ? [d.buildingId] : [])))];
  const systemIds = [...new Set(documents.flatMap((d) => (d.systemId ? [d.systemId] : [])))];
  const vendorIds = [...new Set(documents.flatMap((d) => (d.vendorId ? [d.vendorId] : [])))];
  const [files, buildings, systems, vendors] = await Promise.all([
    fileIds.length > 0
      ? StoredFileModel.find({ fileId: { $in: fileIds } }).select('fileId originalName').lean()
      : [],
    buildingIds.length > 0
      ? BuildingModel.find({ _id: { $in: buildingIds } }).select('nameAr').lean()
      : [],
    systemIds.length > 0
      ? SystemCategoryModel.find({ _id: { $in: systemIds } }).select('nameAr shortToken').lean()
      : [],
    vendorIds.length > 0
      ? VendorModel.find({ _id: { $in: vendorIds } }).select('name').lean()
      : [],
  ]);
  const nameByFileId = new Map(files.map((file) => [file.fileId, file.originalName]));
  const buildingById = new Map(buildings.map((b) => [b._id.toString(), b]));
  const systemById = new Map(systems.map((sys) => [sys._id.toString(), sys]));
  const vendorById = new Map(vendors.map((v) => [v._id.toString(), v]));
  return documents.map((document) => {
    const building = document.buildingId ? buildingById.get(document.buildingId.toString()) : undefined;
    const system = document.systemId ? systemById.get(document.systemId.toString()) : undefined;
    const vendor = document.vendorId ? vendorById.get(document.vendorId.toString()) : undefined;
    return {
      id: document._id.toString(),
      code: document.code,
      titleAr: document.titleAr,
      docType: document.docType,
      fileBadge: document.fileBadge,
      buildingId: document.buildingId?.toString(),
      systemId: document.systemId?.toString(),
      vendorId: document.vendorId?.toString(),
      currentVersion: document.currentVersion,
      currentFileId: document.currentFileId,
      versions: document.versions.map((version) => ({
        version: version.version,
        fileId: version.fileId,
        originalName: nameByFileId.get(version.fileId) ?? version.fileId,
        sizeBytes: version.sizeBytes,
        uploadedById: version.uploadedById.toString(),
        uploadedAt: version.uploadedAt,
        changeNote: version.changeNote,
      })),
      seededFromSource: document.seededFromSource,
      userModifiedAt: document.userModifiedAt,
      buildingNameAr: building?.nameAr,
      systemNameAr: system?.nameAr,
      systemShortToken: system?.shortToken,
      vendorNameAr: vendor?.name,
    };
  });
}

async function findDocumentOr404(
  id: string,
): Promise<mongoose.HydratedDocument<EngineeringDocumentDocument>> {
  if (!mongoose.isValidObjectId(id)) throw notFoundError('المستند المطلوب غير موجود');
  const document = await EngineeringDocumentModel.findById(id);
  if (document == null) throw notFoundError('المستند المطلوب غير موجود');
  return document;
}

async function persistDocumentFile(req: AuthenticatedRequest): Promise<StoredFileDocument> {
  if (req.file == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'يجب إرفاق ملف المستند');
  }
  return persistUploadedFile({
    tempFilePath: req.file.path,
    originalName: req.file.originalname,
    uploadedById: req.user.id,
    category: 'engineering_doc',
    allowedMimeTypes: DOCUMENT_MIME_TYPES,
    linkedEntityType: 'engineering_doc',
  });
}

documentsRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const query = documentListQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (query.buildingId != null && query.buildingId !== '') filter.buildingId = query.buildingId;
    if (query.systemId != null && query.systemId !== '') filter.systemId = query.systemId;
    if (query.docType != null) filter.docType = query.docType;
    if (query.search != null && query.search !== '') {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ titleAr: pattern }, { code: pattern }];
    }
    const documents = (await EngineeringDocumentModel.find(filter)
      .sort({ updatedAt: -1 })
      .lean()) as unknown as EngineeringDocumentDocument[];
    res.json(await toDocumentViews(documents));
  } catch (err) {
    next(err);
  }
});

documentsRouter.post(
  '/',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  handleDocumentUpload,
  async (req, res, next) => {
    let storedFile: StoredFileDocument | null = null;
    try {
      const authReq = req as AuthenticatedRequest;
      const form = documentFormSchema.parse(req.body);
      await assertReferenceExists(BuildingModel, form.buildingId, 'المبنى المطلوب غير موجود');
      await assertReferenceExists(SystemCategoryModel, form.systemId, 'النظام المطلوب غير موجود');
      await assertReferenceExists(VendorModel, form.vendorId, 'المقاول المطلوب غير موجود');
      const code = form.code != null && form.code !== '' ? form.code : `DOC-${ulid().slice(-10)}`;
      if ((await EngineeringDocumentModel.exists({ code })) != null) {
        throw new AppError(409, 'CONFLICT', 'يوجد مستند مسجل بنفس الكود');
      }
      storedFile = await persistDocumentFile(authReq);
      const badge = BADGE_BY_MIME[storedFile.mimeType] ?? 'OTHER';
      const document = await runAudited(
        async (session) => {
          const [created] = await EngineeringDocumentModel.create(
            [
              {
                code,
                titleAr: form.titleAr,
                docType: form.docType,
                fileBadge: badge,
                buildingId: form.buildingId || undefined,
                systemId: form.systemId || undefined,
                vendorId: form.vendorId || undefined,
                currentVersion: 1,
                currentFileId: storedFile!.fileId,
                versions: [
                  {
                    version: 1,
                    fileId: storedFile!.fileId,
                    sizeBytes: storedFile!.sizeBytes,
                    uploadedById: authReq.user.id,
                    uploadedAt: new Date(),
                    changeNote: form.changeNote || undefined,
                  },
                ],
              },
            ],
            session ? { session } : undefined,
          );
          await StoredFileModel.updateOne(
            { fileId: storedFile!.fileId },
            { linkedEntityId: created!._id.toString() },
            session ? { session } : undefined,
          );
          return created!;
        },
        (created) => [
          {
            actor: actorOf(authReq),
            entityType: 'document',
            entityId: created._id.toString(),
            entityCode: created.code,
            actionAr: 'رفع مستند هندسي جديد',
            newState: { currentVersion: 1, fileBadge: created.fileBadge },
          },
        ],
      );
      res.status(201).json(await toDocumentView(document));
    } catch (err) {
      if (storedFile != null) await removePersistedFile(storedFile).catch(() => undefined);
      next(err);
    }
  },
);

documentsRouter.post(
  '/:id/versions',
  requireAuth,
  requirePasswordChanged,
  requireRole('admin', 'inspector'),
  handleDocumentUpload,
  async (req, res, next) => {
    let storedFile: StoredFileDocument | null = null;
    try {
      const authReq = req as AuthenticatedRequest;
      const document = await findDocumentOr404(req.params.id as string);
      const changeNote =
        typeof req.body?.changeNote === 'string' ? req.body.changeNote.trim() : undefined;
      storedFile = await persistDocumentFile(authReq);
      const previousVersion = document.currentVersion;
      const updated = await runAudited(
        async (session) => {
          document.versions.push({
            version: previousVersion + 1,
            fileId: storedFile!.fileId,
            sizeBytes: storedFile!.sizeBytes,
            uploadedById: new mongoose.Types.ObjectId(authReq.user.id),
            uploadedAt: new Date(),
            changeNote: changeNote || undefined,
          });
          document.currentVersion = previousVersion + 1;
          document.currentFileId = storedFile!.fileId;
          document.fileBadge = BADGE_BY_MIME[storedFile!.mimeType] ?? document.fileBadge;
          document.userModifiedAt = new Date();
          await document.save(session ? { session } : undefined);
          await StoredFileModel.updateOne(
            { fileId: storedFile!.fileId },
            { linkedEntityId: document._id.toString() },
            session ? { session } : undefined,
          );
          return document;
        },
        (saved) => [
          {
            actor: actorOf(authReq),
            entityType: 'document',
            entityId: saved._id.toString(),
            entityCode: saved.code,
            actionAr: 'رفع نسخة محدثة من المستند',
            previousState: { currentVersion: previousVersion },
            newState: { currentVersion: saved.currentVersion },
          },
        ],
      );
      res.status(201).json(await toDocumentView(updated));
    } catch (err) {
      if (storedFile != null) await removePersistedFile(storedFile).catch(() => undefined);
      next(err);
    }
  },
);
