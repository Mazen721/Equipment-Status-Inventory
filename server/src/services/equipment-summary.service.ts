import {
  EQUIPMENT_STATUSES,
  MOHESR_EQUIPMENT_CATEGORIES,
  type EquipmentStatus,
  type EquipmentSummary,
  type EquipmentSummaryMode,
  type MohesrEquipmentCategory,
} from 'shared';
import {
  DcReadinessItemModel,
  computeDcHasIssue,
  type DcReadinessItemDocument,
} from '../models/dc-readiness-item.model.js';
import {
  EquipmentItemModel,
  computeIsLicenseExpired,
  type EquipmentItemDocument,
} from '../models/equipment-item.model.js';
import {
  ReadinessAssessmentModel,
  type ReadinessAssessmentDocument,
} from '../models/readiness-assessment.model.js';

const DAY_MS = 86_400_000;
const EXPIRY_ALERT_WINDOW_DAYS = 30;

function emptyStatusCounts(): Record<EquipmentStatus, number> {
  return Object.fromEntries(EQUIPMENT_STATUSES.map((status) => [status, 0])) as Record<
    EquipmentStatus,
    number
  >;
}

function startOfTodayUtc(): Date {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  return today;
}

// Real-time Category × Status Summary (FR-014): the matrix aggregates ONLY
// the 5 stored operational statuses over non-archived items; expired
// licences are a separate overlay number, never a sixth status column.
// The optional vendorId narrows every figure to one contractor — used by
// the contractor-filtered MOHESR equipment report (FR-023 #5).
type SummaryItemRow = Pick<
  EquipmentItemDocument,
  '_id' | 'itemCode' | 'description' | 'quantity' | 'mohesrCategory' | 'status' | 'warrantyOrLicenseExpiry'
>;
type SummaryDcRow = Pick<DcReadinessItemDocument, 'status' | 'notesFlagBlocker'>;

/** Pure summary math over prefetched rows (MOHESR export reuses its rows). */
export function computeEquipmentSummary(
  items: readonly SummaryItemRow[],
  dcItems: readonly SummaryDcRow[],
  assessment: Pick<ReadinessAssessmentDocument, 'universityInfo'> | null,
  mode: EquipmentSummaryMode,
): EquipmentSummary {

  const matrix = Object.fromEntries(
    MOHESR_EQUIPMENT_CATEGORIES.map((category) => [category, emptyStatusCounts()]),
  ) as Record<MohesrEquipmentCategory, Record<EquipmentStatus, number>>;
  const categoryTotals = Object.fromEntries(
    MOHESR_EQUIPMENT_CATEGORIES.map((category) => [category, 0]),
  ) as Record<MohesrEquipmentCategory, number>;
  const statusTotals = emptyStatusCounts();
  let expiredLicensesOverlay = 0;

  const today = startOfTodayUtc();
  const alertHorizon = today.getTime() + EXPIRY_ALERT_WINDOW_DAYS * DAY_MS;
  const expiringLicenses: EquipmentSummary['expiringLicenses'] = [];

  for (const item of items) {
    const weight = mode === 'units' ? item.quantity : 1;
    matrix[item.mohesrCategory][item.status] += weight;
    categoryTotals[item.mohesrCategory] += weight;
    statusTotals[item.status] += weight;
    if (computeIsLicenseExpired(item.warrantyOrLicenseExpiry)) {
      expiredLicensesOverlay += weight;
    }
    const expiry = item.warrantyOrLicenseExpiry;
    if (expiry != null && expiry.getTime() >= today.getTime() && expiry.getTime() <= alertHorizon) {
      expiringLicenses.push({
        id: item._id.toString(),
        itemCode: item.itemCode,
        description: item.description,
        warrantyOrLicenseExpiry: expiry.toISOString(),
        daysRemaining: Math.ceil((expiry.getTime() - today.getTime()) / DAY_MS),
      });
    }
  }
  expiringLicenses.sort((a, b) => a.daysRemaining - b.daysRemaining);

  const issuesCount = dcItems.filter((item) =>
    computeDcHasIssue(item.status, item.notesFlagBlocker),
  ).length;

  return {
    mode,
    matrix,
    categoryTotals,
    statusTotals,
    grandTotal: Object.values(statusTotals).reduce((sum, value) => sum + value, 0),
    expiredLicensesOverlay,
    sectionA: { totalSystems: dcItems.length, issuesCount },
    universityProfile:
      assessment == null
        ? null
        : {
            universityName: assessment.universityInfo.universityName,
            universityType: assessment.universityInfo.universityType,
            assessmentDate: assessment.universityInfo.assessmentDate,
          },
    expiringLicenses,
  };
}

export async function loadEquipmentSummary(
  mode: EquipmentSummaryMode,
  vendorId?: string,
): Promise<EquipmentSummary> {
  const itemFilter: Record<string, unknown> = { isArchived: false };
  const dcFilter: Record<string, unknown> = {};
  if (vendorId != null) {
    itemFilter.responsibleVendorId = vendorId;
    dcFilter.responsibleVendorId = vendorId;
  }
  const [items, dcItems, assessment] = await Promise.all([
    EquipmentItemModel.find(itemFilter)
      .select('itemCode description quantity mohesrCategory status warrantyOrLicenseExpiry')
      .lean(),
    DcReadinessItemModel.find(dcFilter).select('status notesFlagBlocker').lean(),
    ReadinessAssessmentModel.findOne().select('universityInfo').lean(),
  ]);
  return computeEquipmentSummary(items, dcItems, assessment, mode);
}
