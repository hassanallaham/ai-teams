import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { maskSecret, parsePaginationParams } from '../utils/security';
import { testProviderConnection, ProviderConfig } from '../services/llmAdapter';

const router = Router();

function formatProvider(row: Record<string, unknown>) {
  const apiKey = (row.api_key as string | null) || null;
  return {
    id: row.id,
    provider_id: row.provider_id,
    display_name: row.display_name,
    base_url: row.base_url,
    api_key_masked: maskSecret(apiKey),
    has_api_key: Boolean(apiKey && apiKey.trim().length > 0),
    compatible_with: row.compatible_with,
    is_local: Boolean(row.is_local),
    is_mock: Boolean(row.is_mock),
    description: row.description,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const providerSchema = z.object({
  provider_id: z.string().min(1),
  display_name: z.string().min(1),
  base_url: z.string().min(1),
  api_key: z.string().nullable().optional(),
  compatible_with: z.enum(['openai', 'anthropic', 'google', 'none']),
  is_local: z.boolean().optional().default(false),
  is_mock: z.boolean().optional().default(false),
  description: z.string().nullable().optional(),
});

// ==================== PROVIDERS ====================

router.get('/providers', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const compat = typeof req.query.compatible_with === 'string' ? req.query.compatible_with : '';

    const baseQuery = db('providers').modify((qb) => {
      if (search) {
        qb.where((sub) => {
          sub
            .where('provider_id', 'like', `%${search}%`)
            .orWhere('display_name', 'like', `%${search}%`)
            .orWhere('base_url', 'like', `%${search}%`);
        });
      }
      if (compat) {
        qb.andWhere('compatible_with', compat);
      }
    });

    const countRow = await baseQuery.clone().count<{ total: number }>('id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery.clone().orderBy('id', 'desc').limit(pageSize).offset(offset);

    res.json({
      data: rows.map(formatProvider),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/providers/:id', async (req, res, next) => {
  try {
    const row = await db('providers').where({ id: Number(req.params.id) }).first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found' } });
    res.json(formatProvider(row));
  } catch (err) {
    next(err);
  }
});

router.post('/providers', async (req, res, next) => {
  try {
    const parsed = providerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const [id] = await db('providers').insert(parsed.data);
    const created = await db('providers').where({ id }).first();
    res.status(201).json(formatProvider(created));
  } catch (err) {
    next(err);
  }
});

router.put('/providers/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('providers').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found' } });

    const parsed = providerSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }

    const updateData: Record<string, unknown> = { ...parsed.data, updated_at: db.fn.now() };
    // Preserve saved API key if omitted or masked in edit form
    if (
      updateData.api_key === undefined ||
      (typeof updateData.api_key === 'string' && updateData.api_key.includes('••••'))
    ) {
      delete updateData.api_key;
    }

    await db('providers').where({ id }).update(updateData);
    const updated = await db('providers').where({ id }).first();
    res.json(formatProvider(updated));
  } catch (err) {
    next(err);
  }
});

router.delete('/providers/:id', async (req, res, next) => {
  try {
    const deleted = await db('providers').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post('/providers/:id/test', async (req, res, next) => {
  try {
    const provider = (await db('providers').where({ id: Number(req.params.id) }).first()) as
      | ProviderConfig
      | undefined;
    if (!provider) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Provider not found' } });
    const result = await testProviderConnection(provider);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ==================== UNIFIED LLMS ====================

const llmSchema = z
  .object({
    provider: z.number().int().positive(),
    llm_id: z.string().min(1),
    display_name: z.string().min(1),
    type: z.enum(['normal', 'embedder', 'reranker']).default('normal'),
    dimensions: z.number().int().positive().nullable().optional(),
    context_size: z.number().int().positive().default(128000),
    is_reasoner: z.boolean().optional().default(true),
    has_vision_capability: z.boolean().optional().default(false),
    trained_tool_calling: z.boolean().optional().default(true),
    input_cost_per_1m: z.number().min(0).optional().default(0),
    output_cost_per_1m: z.number().min(0).optional().default(0),
    description: z.string().nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'embedder' && (!val.dimensions || val.dimensions <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dimensions'],
        message: 'Embedder LLMs require a positive integer dimensions value.',
      });
    }
  });

router.get('/llms', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : '';
    const providerFilter = req.query.provider ? Number(req.query.provider) : null;

    const baseQuery = db('llms')
      .leftJoin('providers', 'llms.provider', 'providers.id')
      .modify((qb) => {
        if (search) {
          qb.where((sub) => {
            sub
              .where('llms.llm_id', 'like', `%${search}%`)
              .orWhere('llms.display_name', 'like', `%${search}%`)
              .orWhere('providers.display_name', 'like', `%${search}%`);
          });
        }
        if (typeFilter) {
          qb.andWhere('llms.type', typeFilter);
        }
        if (providerFilter) {
          qb.andWhere('llms.provider', providerFilter);
        }
      });

    const countRow = await baseQuery.clone().count<{ total: number }>('llms.id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery
      .clone()
      .select('llms.*', 'providers.display_name as provider_name')
      .orderBy('llms.id', 'desc')
      .limit(pageSize)
      .offset(offset);

    res.json({
      data: rows.map((r: Record<string, any>) => ({
        ...r,
        is_reasoner: Boolean(r.is_reasoner),
        has_vision_capability: Boolean(r.has_vision_capability),
        trained_tool_calling: Boolean(r.trained_tool_calling),
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/llms/:id', async (req, res, next) => {
  try {
    const row = await db('llms')
      .leftJoin('providers', 'llms.provider', 'providers.id')
      .where('llms.id', Number(req.params.id))
      .select('llms.*', 'providers.display_name as provider_name')
      .first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'LLM not found' } });
    res.json({
      ...row,
      is_reasoner: Boolean(row.is_reasoner),
      has_vision_capability: Boolean(row.has_vision_capability),
      trained_tool_calling: Boolean(row.trained_tool_calling),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/llms', async (req, res, next) => {
  try {
    const parsed = llmSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const payload = {
      ...parsed.data,
      dimensions: parsed.data.type === 'embedder' ? parsed.data.dimensions : null,
    };
    const [id] = await db('llms').insert(payload);
    const created = await db('llms')
      .leftJoin('providers', 'llms.provider', 'providers.id')
      .where('llms.id', id)
      .select('llms.*', 'providers.display_name as provider_name')
      .first();
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.put('/llms/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('llms').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'LLM not found' } });

    const merged = { ...existing, ...req.body };
    const parsed = llmSchema.safeParse({
      ...merged,
      provider: Number(merged.provider),
      context_size: Number(merged.context_size),
      dimensions: merged.type === 'embedder' && merged.dimensions ? Number(merged.dimensions) : null,
      is_reasoner: Boolean(merged.is_reasoner),
      has_vision_capability: Boolean(merged.has_vision_capability),
      trained_tool_calling: Boolean(merged.trained_tool_calling),
      input_cost_per_1m: Number(merged.input_cost_per_1m ?? 0),
      output_cost_per_1m: Number(merged.output_cost_per_1m ?? 0),
    });
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }

    await db('llms').where({ id }).update({
      ...parsed.data,
      dimensions: parsed.data.type === 'embedder' ? parsed.data.dimensions : null,
    });
    const updated = await db('llms')
      .leftJoin('providers', 'llms.provider', 'providers.id')
      .where('llms.id', id)
      .select('llms.*', 'providers.display_name as provider_name')
      .first();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/llms/:id', async (req, res, next) => {
  try {
    const deleted = await db('llms').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'LLM not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
