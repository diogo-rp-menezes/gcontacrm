import { Router } from 'express';
import { requireAuth, requireRoles, sendProblem, type AuthedRequest } from '../auth';
import { db, newId, writeAuditLog } from '../db';
import { createTenantSchema, validateBody } from '../validation';

export const tenantsRouter = Router();

tenantsRouter.get('/tenants', requireAuth, requireRoles('admin'), (_req: AuthedRequest, res) => {
  const rows = db
    .prepare(`SELECT id, slug, name, plan, status, created_at, updated_at FROM tenants ORDER BY created_at ASC`)
    .all();
  res.json({ data: rows });
});

tenantsRouter.post(
  '/tenants',
  requireAuth,
  requireRoles('admin'),
  validateBody(createTenantSchema),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { slug, name, plan = 'standard' } = req.body as {
      slug: string;
      name: string;
      plan?: string;
    };

    const existing = db.prepare(`SELECT id FROM tenants WHERE slug = ?`).get(slug);
    if (existing) {
      sendProblem(res, 409, 'Conflito', 'Já existe um escritório cadastrado com este slug.');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();
    db.prepare(
      `INSERT INTO tenants (id, slug, name, plan, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)`,
    ).run(id, slug, name, plan, iso, iso);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'tenant.created',
      entityType: 'tenant',
      entityId: id,
      after: { slug, name, plan },
    });

    res.status(201).json({
      id,
      slug,
      name,
      plan,
      status: 'active',
      created_at: iso,
      updated_at: iso,
    });
  },
);
