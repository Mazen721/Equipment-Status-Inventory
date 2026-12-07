import { AppError } from '../middleware/error-handler.js';
import type { FloorPlanPageDimension } from '../models/floor-plan.model.js';

// Plan-file geometry extraction (T047): POST /api/floor-plans must store
// pageCount and per-page normalized dimensions at upload time so the viewer
// can project (xPercent, yPercent) markers against each page's own size and
// rotation (research §6). Extraction is strict — a plan whose geometry
// cannot be read is rejected loudly instead of stored with wrong metadata.

export interface PlanFileInspection {
  fileKind: 'image' | 'pdf';
  pageCount: number;
  pageDimensions: FloorPlanPageDimension[];
}

const ROTATION_STEPS: ReadonlyArray<0 | 90 | 180 | 270> = [0, 90, 180, 270];

function normalizeRotation(degrees: number): 0 | 90 | 180 | 270 {
  const snapped = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
  return ROTATION_STEPS.find((step) => step === snapped) ?? 0;
}

function corruptFileError(): AppError {
  return new AppError(422, 'VALIDATION_ERROR', 'تعذر قراءة أبعاد الملف — تأكد أن الملف سليم');
}

function pngDimensions(buffer: Buffer): { widthPx: number; heightPx: number } {
  // IHDR is the first chunk: width/height are big-endian uint32 at 16/20.
  if (buffer.length < 24 || buffer.readUInt32BE(12) !== 0x49484452) throw corruptFileError();
  return { widthPx: buffer.readUInt32BE(16), heightPx: buffer.readUInt32BE(20) };
}

function jpegDimensions(buffer: Buffer): { widthPx: number; heightPx: number } {
  // Walk the marker segments until a Start-Of-Frame marker carries the size.
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) throw corruptFileError();
    const marker = buffer[offset + 1]!;
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      return {
        heightPx: buffer.readUInt16BE(offset + 5),
        widthPx: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  throw corruptFileError();
}

function webpDimensions(buffer: Buffer): { widthPx: number; heightPx: number } {
  const chunkType = buffer.subarray(12, 16).toString('latin1');
  if (chunkType === 'VP8X') {
    return {
      widthPx: buffer.readUIntLE(24, 3) + 1,
      heightPx: buffer.readUIntLE(27, 3) + 1,
    };
  }
  if (chunkType === 'VP8L') {
    const bits = buffer.readUInt32LE(21);
    return { widthPx: (bits & 0x3fff) + 1, heightPx: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunkType === 'VP8 ') {
    return {
      widthPx: buffer.readUInt16LE(26) & 0x3fff,
      heightPx: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  throw corruptFileError();
}

function svgDimensions(buffer: Buffer): { widthPx: number; heightPx: number } {
  const text = buffer.subarray(0, 4096).toString('utf8');
  const viewBox = /viewBox\s*=\s*"([\d.\s-]+)"/.exec(text);
  if (viewBox != null) {
    const parts = viewBox[1]!.trim().split(/\s+/).map(Number);
    if (parts.length === 4 && parts[2]! > 0 && parts[3]! > 0) {
      return { widthPx: Math.round(parts[2]!), heightPx: Math.round(parts[3]!) };
    }
  }
  const width = /<svg[^>]*\bwidth\s*=\s*"([\d.]+)"/.exec(text);
  const height = /<svg[^>]*\bheight\s*=\s*"([\d.]+)"/.exec(text);
  if (width != null && height != null) {
    return { widthPx: Math.round(Number(width[1])), heightPx: Math.round(Number(height[1])) };
  }
  throw corruptFileError();
}

const IMAGE_DIMENSION_READERS: Record<
  string,
  (buffer: Buffer) => { widthPx: number; heightPx: number }
> = {
  'image/png': pngDimensions,
  'image/jpeg': jpegDimensions,
  'image/webp': webpDimensions,
  'image/svg+xml': svgDimensions,
};

async function pdfPageDimensions(buffer: Buffer): Promise<FloorPlanPageDimension[]> {
  // The legacy build runs in Node without a worker; page viewports at
  // scale 1 already include each page's own rotation, which is exactly the
  // normalized geometry the viewer projects markers against.
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  try {
    const document = await loadingTask.promise;
    const dimensions: FloorPlanPageDimension[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      dimensions.push({
        pageNumber,
        widthPx: Math.round(viewport.width),
        heightPx: Math.round(viewport.height),
        rotationDeg: normalizeRotation(page.rotate),
      });
    }
    return dimensions;
  } catch {
    throw corruptFileError();
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

export async function inspectPlanFile(
  buffer: Buffer,
  mimeType: string,
): Promise<PlanFileInspection> {
  if (mimeType === 'application/pdf') {
    const pageDimensions = await pdfPageDimensions(buffer);
    return { fileKind: 'pdf', pageCount: pageDimensions.length, pageDimensions };
  }
  const reader = IMAGE_DIMENSION_READERS[mimeType];
  if (reader == null) {
    throw new AppError(422, 'VALIDATION_ERROR', 'نوع الملف غير مسموح به في هذا السياق');
  }
  const { widthPx, heightPx } = reader(buffer);
  if (widthPx <= 0 || heightPx <= 0) throw corruptFileError();
  return {
    fileKind: 'image',
    pageCount: 1,
    pageDimensions: [{ pageNumber: 1, widthPx, heightPx, rotationDeg: 0 }],
  };
}
