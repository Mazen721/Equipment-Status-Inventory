import {
  POINT_HANDOVER_STATUS_LABELS_AR,
  POINT_OPERATION_STATUS_LABELS_AR,
  POINT_READINESS_STATUS_LABELS_AR,
  type PointHandoverStatus,
  type PointOperationStatus,
  type PointReadinessStatus,
} from './enums.js';

// Parser for the three point status dimensions that production data carried
// flattened inside the free-text description, e.g.
// «حالة الاستلام: استلام مبدئي | الجاهزية: جاهز | حالة التشغيل: يعمل جزئياً».
// Used by the lazy backfill on read and by the Excel import path.
//
// Data-safety contract: parsing is all-or-nothing. If the segment is absent
// or ANY of the three values is not a recognized label, this returns null
// and the caller must leave the description (and the fields) untouched —
// free text is never stripped on a guess.

export interface ParsedPointStatusText {
  handoverStatus: PointHandoverStatus;
  readinessStatus: PointReadinessStatus;
  operationStatus: PointOperationStatus;
  /** The description with the matched segment removed (may be ''). */
  remainingDescriptionAr: string;
}

const SEGMENT_PATTERN =
  /حالة\s+الاستلام\s*:\s*([^|]+?)\s*\|\s*الجاهزية\s*:\s*([^|]+?)\s*\|\s*حالة\s+التشغيل\s*:\s*([^|\n]+?)(?=\s*(?:\||\n|$))/;

// Hamza/ya spelling variants seen in hand-typed sheets map onto the canonical
// labels; anything else stays unrecognized on purpose.
const LABEL_ALIASES: Record<string, string> = {
  'جاهز جزئيا': 'جاهز جزئياً',
  'يعمل جزئيا': 'يعمل جزئياً',
  'يعمل بكفاءه': 'يعمل بكفاءة',
  'استلام مبدئى': 'استلام مبدئي',
  'استلام نهائى': 'استلام نهائي',
};

function normalizeLabel(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ').replace(/[.\u061B\u060C]+$/u, '').trim();
  return LABEL_ALIASES[collapsed] ?? collapsed;
}

function valueForLabel<T extends string>(labels: Record<T, string>, raw: string): T | null {
  const normalized = normalizeLabel(raw);
  for (const [value, label] of Object.entries(labels) as [T, string][]) {
    if (label === normalized) return value;
  }
  return null;
}

export function parsePointStatusText(
  descriptionAr: string | null | undefined,
): ParsedPointStatusText | null {
  if (descriptionAr == null || descriptionAr.trim() === '') return null;
  const match = SEGMENT_PATTERN.exec(descriptionAr);
  if (match == null) return null;
  const handoverStatus = valueForLabel(POINT_HANDOVER_STATUS_LABELS_AR, match[1]!);
  const readinessStatus = valueForLabel(POINT_READINESS_STATUS_LABELS_AR, match[2]!);
  const operationStatus = valueForLabel(POINT_OPERATION_STATUS_LABELS_AR, match[3]!);
  if (handoverStatus == null || readinessStatus == null || operationStatus == null) {
    return null;
  }
  const remainingDescriptionAr = (
    descriptionAr.slice(0, match.index) + descriptionAr.slice(match.index + match[0].length)
  )
    .replace(/\s*\|\s*(?=\||$)/g, '')
    .replace(/^\s*\|\s*/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { handoverStatus, readinessStatus, operationStatus, remainingDescriptionAr };
}
