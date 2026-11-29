import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { assertSafeExternalUrl, parsePaginationParams } from '../utils/security';
import { syncToolsDirectory } from '../services/toolRegistry';
import { discoverRemoteMcpTools } from '../services/mcpClient';

const router = Router();

// ==================== WATCHED TOOLS ====================

router.get('/tools', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const activeFilter = req.query.is_active;

    const baseQuery = db('tools').modify((qb) => {
      if (search) {
        qb.where((sub) => {
          sub.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`);
        });
      }
      if (activeFilter === 'true' || activeFilter === '1') qb.andWhere('is_active', 1);
      if (activeFilter === 'false' || activeFilter === '0') qb.andWhere('is_active', 0);
    });

    const countRow = await baseQuery.clone().count<{ total: number }>('id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery.clone().orderBy('name', 'asc').limit(pageSize).offset(offset);

    res.json({
      data: rows.map((r: Record<string, any>) => ({
        ...r,
        require_approval: Boolean(r.require_approval),
        is_active: Boolean(r.is_active),
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/tools/sync', async (_req, res, next) => {
  try {
    const result = await syncToolsDirectory();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ==================== REMOTE MCPS ====================

function formatMcp(row: Record<string, unknown>) {
  let cachedTools: unknown[] = [];
  try {
    cachedTools = JSON.parse((row.cached_tools_json as string) || '[]');
  } catch {
    cachedTools = [];
  }
  return {
    id: row.id,
    name: row.name,
    display_name: row.display_name,
    transport: row.transport,
    endpoint_url: row.endpoint_url,
    auth_type: row.auth_type,
    has_auth_config: Boolean(row.auth_config_json && String(row.auth_config_json).trim().length > 2),
    cached_tools: cachedTools,
    is_enabled: Boolean(row.is_enabled),
    last_synced_at: row.last_synced_at,
    description: row.description,
  };
}

const mcpSchema = z.object({
  name: z.string().min(1),
  display_name: z.string().min(1),
  transport: z.enum(['streamable_http', 'sse']).default('streamable_http'),
  endpoint_url: z.string().url(),
  auth_type: z.enum(['none', 'bearer', 'api_key_header', 'custom_headers']).default('none'),
  auth_config_json: z.string().nullable().optional(),
  is_enabled: z.boolean().optional().default(true),
  description: z.string().nullable().optional(),
});

router.get('/mcps', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const baseQuery = db('mcps').modify((qb) => {
      if (search) {
        qb.where((sub) => {
          sub
            .where('name', 'like', `%${search}%`)
            .orWhere('display_name', 'like', `%${search}%`)
            .orWhere('endpoint_url', 'like', `%${search}%`);
        });
      }
    });
    const countRow = await baseQuery.clone().count<{ total: number }>('id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery.clone().orderBy('id', 'desc').limit(pageSize).offset(offset);
    res.json({
      data: rows.map(formatMcp),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/mcps/:id', async (req, res, next) => {
  try {
    const row = await db('mcps').where({ id: Number(req.params.id) }).first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    res.json(formatMcp(row));
  } catch (err) {
    next(err);
  }
});

router.post('/mcps', async (req, res, next) => {
  try {
    const parsed = mcpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const [id] = await db('mcps').insert(parsed.data);
    const created = await db('mcps').where({ id }).first();
    res.status(201).json(formatMcp(created));
  } catch (err) {
    next(err);
  }
});

router.put('/mcps/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('mcps').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });

    const parsed = mcpSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const updateData = { ...parsed.data };
    if (updateData.auth_config_json === undefined || updateData.auth_config_json === '') {
      delete updateData.auth_config_json;
    }

    await db('mcps').where({ id }).update(updateData);
    const updated = await db('mcps').where({ id }).first();
    res.json(formatMcp(updated));
  } catch (err) {
    next(err);
  }
});

router.delete('/mcps/:id', async (req, res, next) => {
  try {
    const deleted = await db('mcps').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post('/mcps/:id/sync', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const mcp = await db('mcps').where({ id }).first();
    if (!mcp) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });

    const tools = await discoverRemoteMcpTools(mcp);
    await db('mcps').where({ id }).update({
      cached_tools_json: JSON.stringify(tools),
      last_synced_at: db.fn.now(),
    });
    const updated = await db('mcps').where({ id }).first();
    res.json({ discovered_count: tools.length, mcp: formatMcp(updated) });
  } catch (err) {
    res.status(502).json({ error: { code: 'MCP_SYNC_FAILED', message: (err as Error).message } });
  }
});

// ==================== SKILLS ====================

const skillSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  source_type: z.enum(['manual', 'url']).default('manual'),
  source_url: z.string().nullable().optional(),
  content: z.string().min(1),
  version: z.string().optional().default('1.0.0'),
  is_enabled: z.boolean().optional().default(true),
});

router.get('/skills', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const sourceType = typeof req.query.source_type === 'string' ? req.query.source_type : '';

    const baseQuery = db('skills').modify((qb) => {
      if (search) {
        qb.where((sub) => {
          sub.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`);
        });
      }
      if (sourceType) qb.andWhere('source_type', sourceType);
    });

    const countRow = await baseQuery.clone().count<{ total: number }>('id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery.clone().orderBy('id', 'desc').limit(pageSize).offset(offset);

    res.json({
      data: rows.map((r: Record<string, any>) => ({ ...r, is_enabled: Boolean(r.is_enabled) })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/skills/:id', async (req, res, next) => {
  try {
    const row = await db('skills').where({ id: Number(req.params.id) }).first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Skill not found' } });
    res.json({ ...row, is_enabled: Boolean(row.is_enabled) });
  } catch (err) {
    next(err);
  }
});

router.post('/skills', async (req, res, next) => {
  try {
    const parsed = skillSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const [id] = await db('skills').insert(parsed.data);
    const created = await db('skills').where({ id }).first();
    res.status(201).json({ ...created, is_enabled: Boolean(created.is_enabled) });
  } catch (err) {
    next(err);
  }
});

router.post('/skills/import-url', async (req, res, next) => {
  try {
    const bodySchema = z.object({
      url: z.string().url(),
      name: z.string().min(1).optional(),
      description: z.string().optional(),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }

    const safeUrl = assertSafeExternalUrl(parsed.data.url);
    const fetchRes = await fetch(safeUrl.toString(), { signal: AbortSignal.timeout(12000) });
    if (!fetchRes.ok) {
      return res.status(502).json({ error: { code: 'FETCH_FAILED', message: `HTTP ${fetchRes.status}` } });
    }
    const content = await fetchRes.text();
    const derivedName =
      parsed.data.name ||
      safeUrl.pathname
        .split('/')
        .pop()
        ?.replace(/\.(md|txt|json)$/i, '') ||
      `skill-${Date.now()}`;

    const [id] = await db('skills').insert({
      name: derivedName,
      description: parsed.data.description || `Imported from ${safeUrl.hostname}`,
      source_type: 'url',
      source_url: safeUrl.toString(),
      content,
      version: '1.0.0',
      is_enabled: 1,
      last_fetched_at: db.fn.now(),
    });
    const created = await db('skills').where({ id }).first();
    res.status(201).json({ ...created, is_enabled: Boolean(created.is_enabled) });
  } catch (err) {
    next(err);
  }
});

router.post('/skills/:id/refresh', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const skill = await db('skills').where({ id }).first();
    if (!skill) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Skill not found' } });
    if (!skill.source_url) {
      return res.status(400).json({ error: { code: 'INVALID_SOURCE', message: 'Manual skills do not have a source_url.' } });
    }

    const safeUrl = assertSafeExternalUrl(skill.source_url);
    const fetchRes = await fetch(safeUrl.toString(), { signal: AbortSignal.timeout(12000) });
    if (!fetchRes.ok) {
      return res.status(502).json({ error: { code: 'FETCH_FAILED', message: `HTTP ${fetchRes.status}` } });
    }
    const content = await fetchRes.text();
    await db('skills').where({ id }).update({
      content,
      last_fetched_at: db.fn.now(),
      updated_at: db.fn.now(),
    });
    const updated = await db('skills').where({ id }).first();
    res.json({ ...updated, is_enabled: Boolean(updated.is_enabled) });
  } catch (err) {
    next(err);
  }
});

router.put('/skills/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('skills').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Skill not found' } });

    const parsed = skillSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    await db('skills').where({ id }).update({ ...parsed.data, updated_at: db.fn.now() });
    const updated = await db('skills').where({ id }).first();
    res.json({ ...updated, is_enabled: Boolean(updated.is_enabled) });
  } catch (err) {
    next(err);
  }
});

router.delete('/skills/:id', async (req, res, next) => {
  try {
    const deleted = await db('skills').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Skill not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
