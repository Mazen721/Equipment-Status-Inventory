import { parsePointStatusText } from 'shared';
import type { HydratedDocument } from 'mongoose';
import {
  HandoverPointModel,
  type HandoverPointDocument,
} from '../models/handover-point.model.js';

// Lazy backfill for the doctor's three point status dimensions. Production
// points imported before these fields existed carry them flattened inside
// the description («حالة الاستلام: … | الجاهزية: … | حالة التشغيل: …»).
// On read (list/detail) any point whose three fields are still unset and
// whose description parses cleanly gets the fields populated, the matched
// segment removed from the description, and the change persisted — so no
// manual migration step is ever needed. parsePointStatusText is
// all-or-nothing: an unrecognized value leaves the point completely
// untouched, so free text is never lost on a guess.
//
// The backfill deliberately does NOT bump `revision` or stamp
// `userModifiedAt`: it is a representation change of data already on the
// point, not a user edit, and must not invalidate offline baseRevision
// operations captured against the point.

function needsBackfill(point: HandoverPointDocument): boolean {
  return (
    point.handoverStatus == null && point.readinessStatus == null && point.operationStatus == null
  );
}

/** Backfill one hydrated point in place; returns true when it changed. */
export async function backfillPointStatusFields(
  point: HydratedDocument<HandoverPointDocument>,
): Promise<boolean> {
  if (!needsBackfill(point)) return false;
  const parsed = parsePointStatusText(point.descriptionAr);
  if (parsed == null) return false;
  point.handoverStatus = parsed.handoverStatus;
  point.readinessStatus = parsed.readinessStatus;
  point.operationStatus = parsed.operationStatus;
  point.descriptionAr = parsed.remainingDescriptionAr;
  await point.save();
  return true;
}

/** Backfill a page of hydrated points (list reads). */
export async function backfillPointStatusFieldsMany(
  points: HydratedDocument<HandoverPointDocument>[],
): Promise<void> {
  for (const point of points) {
    await backfillPointStatusFields(point);
  }
}

/**
 * Report reads work on lean rows; this returns label-ready dimension values
 * for a lean point, backfilling the stored document first when needed so
 * reports show the same values as the points table.
 */
export async function backfillLeanPointStatusFields(point: {
  _id: { toString(): string };
  descriptionAr?: string;
  handoverStatus?: string | null;
  readinessStatus?: string | null;
  operationStatus?: string | null;
}): Promise<void> {
  if (
    point.handoverStatus != null ||
    point.readinessStatus != null ||
    point.operationStatus != null
  ) {
    return;
  }
  const parsed = parsePointStatusText(point.descriptionAr);
  if (parsed == null) return;
  await HandoverPointModel.updateOne(
    {
      _id: point._id,
      handoverStatus: null,
      readinessStatus: null,
      operationStatus: null,
    },
    {
      $set: {
        handoverStatus: parsed.handoverStatus,
        readinessStatus: parsed.readinessStatus,
        operationStatus: parsed.operationStatus,
        descriptionAr: parsed.remainingDescriptionAr,
      },
    },
  );
  point.handoverStatus = parsed.handoverStatus;
  point.readinessStatus = parsed.readinessStatus;
  point.operationStatus = parsed.operationStatus;
  point.descriptionAr = parsed.remainingDescriptionAr;
}
