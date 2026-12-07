import { Router, type Request } from 'express';
import {
  REPORT_TITLES_AR,
  reportExportQuerySchema,
  reportTypeSchema,
  type ReportExportQuery,
  type ReportType,
} from 'shared';
import {
  requireAuth,
  requirePasswordChanged,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { notFoundError } from '../middleware/error-handler.js';
import { recordAuditEntry, type AuditActor } from '../services/audit.service.js';
import { buildReportData, buildReportExcel } from '../services/reports.service.js';

export const reportsRouter = Router();

reportsRouter.use(requireAuth, requirePasswordChanged);

function actorOf(req: AuthenticatedRequest): AuditActor {
  return { id: req.user.id, nameAr: req.user.fullNameAr, role: req.user.role };
}

function parseReportType(rawType: string | string[]): ReportType {
  const parsed = reportTypeSchema.safeParse(rawType);
  if (!parsed.success) throw notFoundError('نوع التقرير غير معروف');
  return parsed.data;
}

function appliedFiltersOf(query: ReportExportQuery): Record<string, unknown> {
  const applied: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      applied[key] = value instanceof Date ? value.toISOString() : value;
    }
  }
  return applied;
}

// Every report generation — data or Excel — is an auditable event
// (contracts/rest-api.md §5, FR-023).
async function auditReportExport(
  req: AuthenticatedRequest,
  reportType: ReportType,
  format: 'data' | 'excel',
  query: ReportExportQuery,
  rowCount: number,
): Promise<void> {
  const titleAr = REPORT_TITLES_AR[reportType];
  await recordAuditEntry({
    actor: actorOf(req),
    entityType: 'report',
    entityId: reportType,
    entityCode: reportType,
    actionAr: format === 'excel' ? `تصدير ${titleAr} إلى Excel` : `عرض ${titleAr}`,
    tone: 'standard',
    newState: { reportType, format, filters: appliedFiltersOf(query), rowCount },
  });
}

reportsRouter.get('/:reportType/data', async (req: Request, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const reportType = parseReportType(req.params.reportType);
    const query = reportExportQuerySchema.parse(req.query);
    const { data, rowCount } = await buildReportData(reportType, query, {
      generatedByNameAr: authReq.user.fullNameAr,
    });
    await auditReportExport(authReq, reportType, 'data', query, rowCount);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/:reportType/excel', async (req: Request, res, next) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const reportType = parseReportType(req.params.reportType);
    const query = reportExportQuerySchema.parse(req.query);
    const { buffer, fileName, rowCount } = await buildReportExcel(reportType, query, {
      generatedByNameAr: authReq.user.fullNameAr,
    });
    await auditReportExport(authReq, reportType, 'excel', query, rowCount);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});
