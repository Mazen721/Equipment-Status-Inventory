import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import multer from 'multer';
import { ulid } from 'ulid';
import { env } from '../config/env.js';
import {
  StoredFileModel,
  type StoredFileCategory,
  type StoredFileDocument,
  type StoredFileLinkedEntityType,
} from '../models/stored-file.model.js';
import { AppError } from './error-handler.js';

// Hardened upload pipeline (research §3, contracts/rest-api.md §2): files are
// received under a random temp name, their REAL type is sniffed from magic
// bytes (never trusted from the client), hashed, and only then registered as
// a StoredFile under an unguessable UUID/ULID fileId.
export const DOCUMENT_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const PHOTO_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export function createUploadMiddleware(maxBytes: number): multer.Multer {
  return multer({
    storage: multer.diskStorage({
      destination: async (_req, _file, callback) => {
        try {
          await fs.mkdir(env.uploadDir, { recursive: true });
          callback(null, env.uploadDir);
        } catch (err) {
          callback(err as Error, env.uploadDir);
        }
      },
      filename: (_req, _file, callback) => {
        callback(null, `.tmp-${randomUUID()}`);
      },
    }),
    limits: { fileSize: maxBytes, files: 1 },
  });
}

export const documentUpload = createUploadMiddleware(DOCUMENT_UPLOAD_MAX_BYTES);
export const photoUpload = createUploadMiddleware(PHOTO_UPLOAD_MAX_BYTES);

/**
 * Runs the document upload parser and normalizes multer failures (oversize
 * file, unexpected field) into the standard Arabic error envelope instead of
 * leaking a 500.
 */
export function handleDocumentUpload(req: Request, res: Response, next: NextFunction): void {
  documentUpload.single('file')(req, res, (err: unknown) => {
    if (err == null) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      next(new AppError(422, 'VALIDATION_ERROR', 'حجم الملف يتجاوز الحد الأقصى 25 ميجابايت'));
      return;
    }
    next(
      err instanceof multer.MulterError
        ? new AppError(422, 'VALIDATION_ERROR', 'تعذر استقبال الملف المرفوع')
        : err,
    );
  });
}

/** Photo counterpart of handleDocumentUpload (10 MB chunked photo gate). */
export function handlePhotoUpload(req: Request, res: Response, next: NextFunction): void {
  photoUpload.single('file')(req, res, (err: unknown) => {
    if (err == null) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      next(new AppError(422, 'VALIDATION_ERROR', 'حجم الصورة يتجاوز الحد الأقصى 10 ميجابايت'));
      return;
    }
    next(
      err instanceof multer.MulterError
        ? new AppError(422, 'VALIDATION_ERROR', 'تعذر استقبال الصورة المرفوعة')
        : err,
    );
  });
}

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'image/vnd.dwg': '.dwg',
  'image/vnd.dxf': '.dxf',
};

// DWG files start with an "AC1x" version stamp; DXF files are plain text
// starting with section markers — neither is detectable by file-type.
function sniffLegacyCadType(buffer: Buffer, originalName: string): string | null {
  const extension = path.extname(originalName).toLowerCase();
  if (extension === '.dwg' && buffer.subarray(0, 4).toString('latin1').startsWith('AC1')) {
    return 'image/vnd.dwg';
  }
  if (extension === '.dxf' && /^\s*0\s*[\r\n]+\s*SECTION/.test(buffer.subarray(0, 64).toString('latin1'))) {
    return 'image/vnd.dxf';
  }
  return null;
}

function sniffSvgType(buffer: Buffer): string | null {
  const head = buffer.subarray(0, 512).toString('utf8').trimStart();
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))
    ? 'image/svg+xml'
    : null;
}

export interface PersistUploadedFileInput {
  tempFilePath: string;
  originalName: string;
  uploadedById: string;
  category: StoredFileCategory;
  /** When set, the sniffed real type must be in this list (per-endpoint rule). */
  allowedMimeTypes?: readonly string[];
  clientPhotoId?: string;
  clientOperationId?: string;
  linkedEntityType?: StoredFileLinkedEntityType | null;
  linkedEntityId?: string | null;
  isOrphanCandidate?: boolean;
}

/**
 * Sniffs, hashes, renames, and registers one multer-received temp file.
 * Rejects (and deletes) anything whose real bytes are not an allowed type.
 */
export async function persistUploadedFile(
  input: PersistUploadedFileInput,
): Promise<StoredFileDocument> {
  const buffer = await fs.readFile(input.tempFilePath);
  const detected = await fileTypeFromBuffer(buffer);
  const mimeType =
    detected?.mime ?? sniffSvgType(buffer) ?? sniffLegacyCadType(buffer, input.originalName);
  if (mimeType == null || EXTENSION_BY_MIME[mimeType] == null) {
    await fs.rm(input.tempFilePath, { force: true });
    throw new AppError(422, 'VALIDATION_ERROR', 'نوع الملف غير مدعوم أو تالف');
  }
  if (input.allowedMimeTypes != null && !input.allowedMimeTypes.includes(mimeType)) {
    await fs.rm(input.tempFilePath, { force: true });
    throw new AppError(422, 'VALIDATION_ERROR', 'نوع الملف غير مسموح به في هذا السياق');
  }
  const fileId = ulid();
  const storageRelativePath = `${fileId}${EXTENSION_BY_MIME[mimeType]}`;
  await fs.rename(input.tempFilePath, path.join(env.uploadDir, storageRelativePath));
  return StoredFileModel.create({
    fileId,
    originalName: input.originalName,
    storageRelativePath,
    mimeType,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    uploadedById: input.uploadedById,
    category: input.category,
    clientPhotoId: input.clientPhotoId,
    clientOperationId: input.clientOperationId,
    linkedEntityType: input.linkedEntityType ?? null,
    linkedEntityId: input.linkedEntityId ?? null,
    isOrphanCandidate: input.isOrphanCandidate ?? false,
  });
}

/** Deletes a registered StoredFile and its bytes (rollback for failed creates). */
export async function removePersistedFile(storedFile: StoredFileDocument): Promise<void> {
  await fs.rm(resolveStoredFilePath(storedFile), { force: true });
  await StoredFileModel.deleteOne({ _id: storedFile._id });
}

export function resolveStoredFilePath(storedFile: StoredFileDocument): string {
  // storageRelativePath is server-generated (fileId + fixed extension), so
  // joining it under UPLOAD_DIR can never traverse outside the volume.
  return path.join(env.uploadDir, storedFile.storageRelativePath);
}
