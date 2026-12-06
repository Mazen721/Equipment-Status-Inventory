import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePasswordChanged } from '../middleware/auth.js';
import { AUDIT_ENTITY_TYPES, AuditEntryModel } from '../models/audit-entry.model.js';

export const auditRouter = Router();

const auditQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  entityId: z.string().min(1).optional(),
  actorId: z.string().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

// Read-only paginated Audit Timeline (contracts/rest-api.md §5). Entries are
// append-only; there is intentionally no write route here.
auditRouter.get('/', requireAuth, requirePasswordChanged, async (req, res, next) => {
  try {
    const query = auditQuerySchema.parse(req.query);
    const filter: Record<string, string> = {};
    if (query.entityType) filter.entityType = query.entityType;
    if (query.entityId) filter.entityId = query.entityId;
    if (query.actorId) filter.actorId = query.actorId;
    const [entries, total] = await Promise.all([
      AuditEntryModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .lean(),
      AuditEntryModel.countDocuments(filter),
    ]);
    res.json({
      entries: entries.map((entry) => ({ ...entry, id: entry._id.toString() })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    });
  } catch (err) {
    next(err);
  }
});
