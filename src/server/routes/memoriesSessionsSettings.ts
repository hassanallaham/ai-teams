import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { parsePaginationParams } from '../utils/security';
import {
  abortSessionRun,
  compactSessionHistory,
  computeSessionTelemetry,
  resolveToolApproval,
  runTeamSession,
  subscribeSessionStream,
} from '../services/orchestrator';
import { getPublicSettings, updateSettings } from '../services/settingsService';

const router = Router();

// ==================== MEMORIES ====================

const memorySchema = z.object({
  agent: z.number().int().positive(),
  category: z.string().nullable().optional(),
  tags: z.array(z.string()).optional().default([]),
  memo: z.string().min(1),
});

router.get('/memories', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const agentFilter = req.query.agent ? Number(req.query.agent) : null;
    const categoryFilter = typeof req.query.category === 'string' ? req.query.category : '';
    const includeDeleted = req.query.include_deleted === 'true';

    const baseQuery = db('memories')
      .leftJoin('agents', 'memories.agent', 'agents.id')
      .modify((qb) => {
        if (!includeDeleted) qb.whereNull('memories.deleted_at');
        if (agentFilter) qb.andWhere('memories.agent', agentFilter);
        if (categoryFilter) qb.andWhere('memories.category', 'like', `%${categoryFilter}%`);
        if (search) {
          qb.where((sub) => {
            sub
              .where('memories.memo', 'like', `%${search}%`)
              .orWhere('memories.category', 'like', `%${search}%`)
              .orWhere('memories.tags', 'like', `%${search}%`);
          });
        }
      });

    const countRow = await baseQuery.clone().count<{ total: number }>('memories.id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery
      .clone()
      .select('memories.*', 'agents.name as agent_name')
      .orderBy('memories.updated_at', 'desc')
      .limit(pageSize)
      .offset(offset);

    res.json({
      data: rows.map((r: Record<string, any>) => ({
        ...r,
        tags: JSON.parse(r.tags || '[]'),
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/memories', async (req, res, next) => {
  try {
    const parsed = memorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const [id] = await db('memories').insert({
      agent: parsed.data.agent,
      category: parsed.data.category ?? null,
      tags: JSON.stringify(parsed.data.tags),
      memo: parsed.data.memo,
      deleted_at: null,
    });
    const created = await db('memories')
      .leftJoin('agents', 'memories.agent', 'agents.id')
      .where('memories.id', id)
      .select('memories.*', 'agents.name as agent_name')
      .first();
    res.status(201).json({ ...created, tags: JSON.parse(created.tags || '[]') });
  } catch (err) {
    next(err);
  }
});

router.put('/memories/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = memorySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const updates: Record<string, unknown> = { updated_at: db.fn.now() };
    if (parsed.data.agent !== undefined) updates.agent = parsed.data.agent;
    if (parsed.data.category !== undefined) updates.category = parsed.data.category;
    if (parsed.data.tags !== undefined) updates.tags = JSON.stringify(parsed.data.tags);
    if (parsed.data.memo !== undefined) updates.memo = parsed.data.memo;

    await db('memories').where({ id }).update(updates);
    const updated = await db('memories')
      .leftJoin('agents', 'memories.agent', 'agents.id')
      .where('memories.id', id)
      .select('memories.*', 'agents.name as agent_name')
      .first();
    if (!updated) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Memory not found' } });
    res.json({ ...updated, tags: JSON.parse(updated.tags || '[]') });
  } catch (err) {
    next(err);
  }
});

router.delete('/memories/:id', async (req, res, next) => {
  try {
    const updated = await db('memories')
      .where({ id: Number(req.params.id) })
      .update({ deleted_at: db.fn.now(), updated_at: db.fn.now() });
    if (!updated) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Memory not found' } });
    res.json({ soft_deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post('/memories/:id/restore', async (req, res, next) => {
  try {
    const updated = await db('memories')
      .where({ id: Number(req.params.id) })
      .update({ deleted_at: null, updated_at: db.fn.now() });
    if (!updated) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Memory not found' } });
    res.json({ restored: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/memories/:id/purge', async (req, res, next) => {
  try {
    const deleted = await db('memories').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Memory not found' } });
    res.json({ purged: true });
  } catch (err) {
    next(err);
  }
});

// ==================== SESSIONS & REAL-TIME CHAT ====================

const sessionSchema = z.object({
  title: z.string().min(1),
  team: z.number().int().positive(),
  compaction_threshold_pct: z.number().int().min(20).max(98).optional().default(80),
});

router.get('/sessions', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const baseQuery = db('sessions')
      .leftJoin('teams', 'sessions.team', 'teams.id')
      .modify((qb) => {
        if (search) {
          qb.where((sub) => {
            sub.where('sessions.title', 'like', `%${search}%`).orWhere('teams.name', 'like', `%${search}%`);
          });
        }
      });

    const countRow = await baseQuery.clone().count<{ total: number }>('sessions.id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery
      .clone()
      .select('sessions.*', 'teams.name as team_name', 'teams.type as team_type')
      .orderBy('sessions.updated_at', 'desc')
      .limit(pageSize)
      .offset(offset);

    res.json({
      data: rows,
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/sessions/:id', async (req, res, next) => {
  try {
    const row = await db('sessions')
      .leftJoin('teams', 'sessions.team', 'teams.id')
      .where('sessions.id', Number(req.params.id))
      .select('sessions.*', 'teams.name as team_name', 'teams.type as team_type')
      .first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Session not found' } });
    res.json(row);
  } catch (err) {
    next(err);
  }
});

router.post('/sessions', async (req, res, next) => {
  try {
    const parsed = sessionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const [id] = await db('sessions').insert(parsed.data);
    const created = await db('sessions')
      .leftJoin('teams', 'sessions.team', 'teams.id')
      .where('sessions.id', id)
      .select('sessions.*', 'teams.name as team_name', 'teams.type as team_type')
      .first();
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.put('/sessions/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const parsed = sessionSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    await db('sessions').where({ id }).update({ ...parsed.data, updated_at: db.fn.now() });
    const updated = await db('sessions')
      .leftJoin('teams', 'sessions.team', 'teams.id')
      .where('sessions.id', id)
      .select('sessions.*', 'teams.name as team_name', 'teams.type as team_type')
      .first();
    if (!updated) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Session not found' } });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/sessions/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    abortSessionRun(id);
    const deleted = await db('sessions').where({ id }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Session not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/sessions/:id/messages', async (req, res, next) => {
  try {
    const sessionId = Number(req.params.id);
    const rows = await db('messages')
      .leftJoin('agents as sender', 'messages.agent', 'sender.id')
      .leftJoin('agents as recipient', 'messages.to_agent', 'recipient.id')
      .leftJoin('tools', 'messages.tool', 'tools.id')
      .where('messages.session', sessionId)
      .select(
        'messages.*',
        'sender.name as agent_name',
        'recipient.name as to_agent_name',
        'tools.name as tool_name'
      )
      .orderBy('messages.id', 'asc');
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/sessions/:id/stream', (req, res) => {
  const sessionId = Number(req.params.id);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`event: connected\ndata: ${JSON.stringify({ session_id: sessionId })}\n\n`);
  const unsubscribe = subscribeSessionStream(sessionId, res);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

router.post('/sessions/:id/messages', async (req, res, next) => {
  try {
    const sessionId = Number(req.params.id);
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ error: { code: 'EMPTY_MESSAGE', message: 'Message content is required.' } });
    }
    // Kick off team run asynchronously so SSE listeners receive live events
    void runTeamSession(sessionId, content);
    res.status(202).json({ started: true, session_id: sessionId });
  } catch (err) {
    next(err);
  }
});

router.post('/sessions/:id/approvals/:messageId', (req, res) => {
  const sessionId = Number(req.params.id);
  const messageId = Number(req.params.messageId);
  const approved = Boolean(req.body?.approved);
  const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback : undefined;
  const ok = resolveToolApproval(sessionId, messageId, approved, feedback);
  if (!ok) {
    return res.status(404).json({ error: { code: 'NO_PENDING_APPROVAL', message: 'Approval prompt no longer active.' } });
  }
  res.json({ resolved: true, approved });
});

router.post('/sessions/:id/compact', async (req, res, next) => {
  try {
    const result = await compactSessionHistory(Number(req.params.id));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/sessions/:id/abort', (req, res) => {
  const aborted = abortSessionRun(Number(req.params.id));
  res.json({ aborted });
});

router.get('/sessions/:id/telemetry', async (req, res, next) => {
  try {
    const telemetry = await computeSessionTelemetry(Number(req.params.id));
    res.json(telemetry);
  } catch (err) {
    next(err);
  }
});

// ==================== SETTINGS & DOCS ====================

router.get('/settings', async (_req, res, next) => {
  try {
    res.json(await getPublicSettings());
  } catch (err) {
    next(err);
  }
});

router.put('/settings', async (req, res, next) => {
  try {
    res.json(await updateSettings(req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.get('/docs', (_req, res) => {
  const docsDir = path.resolve(process.cwd(), 'docs');
  if (!fs.existsSync(docsDir)) return res.json({ files: [] });
  const files = fs.readdirSync(docsDir).filter((f) => f.endsWith('.md'));
  res.json({ files });
});

router.get('/docs/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.resolve(process.cwd(), 'docs', filename);
  if (!fs.existsSync(filePath) || !filename.endsWith('.md')) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Doc file not found' } });
  }
  res.json({ filename, content: fs.readFileSync(filePath, 'utf-8') });
});

export default router;
