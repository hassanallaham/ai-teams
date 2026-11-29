import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection';
import { parsePaginationParams } from '../utils/security';
import { buildAgentSystemPrompt } from '../services/promptBuilder';

const router = Router();

async function hydrateAgent(row: Record<string, any>): Promise<Record<string, any>> {
  const id = Number(row.id);
  const tools = await db('agents_tools')
    .join('tools', 'agents_tools.tool', 'tools.id')
    .where('agents_tools.agent', id)
    .select('tools.id', 'tools.name', 'tools.description', 'tools.require_approval');

  const mcpLinks = await db('agents_mcps')
    .join('mcps', 'agents_mcps.mcp', 'mcps.id')
    .where('agents_mcps.mcp', '>', 0)
    .andWhere('agents_mcps.agent', id)
    .select('agents_mcps.mcp', 'mcps.display_name as mcp_name', 'agents_mcps.require_approval_override');

  const skills = await db('agents_skills')
    .join('skills', 'agents_skills.skill', 'skills.id')
    .where('agents_skills.agent', id)
    .select('skills.id', 'skills.name', 'skills.description');

  const contacts = await db('agents_contacts')
    .join('agents', 'agents_contacts.contact', 'agents.id')
    .where('agents_contacts.agent', id)
    .select(
      'agents_contacts.contact',
      'agents.name as contact_name',
      'agents.description as contact_description',
      'agents_contacts.ask_or_delegate'
    );

  return {
    ...row,
    is_system: Boolean(row.is_system),
    tool_ids: tools.map((t) => t.id),
    tools: tools.map((t) => ({ ...t, require_approval: Boolean(t.require_approval) })),
    mcp_links: mcpLinks.map((m) => ({
      ...m,
      require_approval_override:
        m.require_approval_override === null ? null : Boolean(m.require_approval_override),
    })),
    skill_ids: skills.map((s) => s.id),
    skills,
    contacts,
  };
}

const agentSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  llm: z.number().int().positive(),
  directions: z.string().nullable().optional(),
  output_schema: z.string().nullable().optional(),
  output_type: z.enum(['text', 'json']).default('text'),
  output_directions: z.string().nullable().optional(),
  max_output: z.number().int().positive().nullable().optional(),
  temperature: z.number().min(0).max(2).optional().default(0.6),
  note: z.string().nullable().optional(),
  tool_ids: z.array(z.number().int().positive()).optional(),
  mcp_links: z
    .array(z.object({ mcp: z.number().int().positive(), require_approval_override: z.boolean().nullable().optional() }))
    .optional(),
  skill_ids: z.array(z.number().int().positive()).optional(),
  contacts: z
    .array(z.object({ contact: z.number().int().positive(), ask_or_delegate: z.enum(['ask', 'delegate']) }))
    .optional(),
});

async function assertNormalLlm(llmId: number) {
  const llm = await db('llms').where({ id: llmId }).first();
  if (!llm) throw new Error('Selected LLM does not exist.');
  if (llm.type !== 'normal') {
    throw new Error(`Agent LLM must have type "normal", but "${llm.display_name}" is "${llm.type}".`);
  }
}

async function syncAgentRelations(agentId: number, data: z.infer<typeof agentSchema>) {
  if (data.tool_ids !== undefined) {
    await db('agents_tools').where({ agent: agentId }).delete();
    for (const toolId of data.tool_ids) {
      await db('agents_tools').insert({ agent: agentId, tool: toolId }).onConflict(['agent', 'tool']).ignore();
    }
  }
  if (data.mcp_links !== undefined) {
    await db('agents_mcps').where({ agent: agentId }).delete();
    for (const link of data.mcp_links) {
      await db('agents_mcps')
        .insert({
          agent: agentId,
          mcp: link.mcp,
          require_approval_override: link.require_approval_override ?? null,
        })
        .onConflict(['agent', 'mcp'])
        .ignore();
    }
  }
  if (data.skill_ids !== undefined) {
    await db('agents_skills').where({ agent: agentId }).delete();
    for (const skillId of data.skill_ids) {
      await db('agents_skills').insert({ agent: agentId, skill: skillId }).onConflict(['agent', 'skill']).ignore();
    }
  }
  if (data.contacts !== undefined) {
    await db('agents_contacts').where({ agent: agentId }).delete();
    for (const c of data.contacts) {
      if (c.contact === agentId) continue;
      await db('agents_contacts')
        .insert({ agent: agentId, contact: c.contact, ask_or_delegate: c.ask_or_delegate })
        .onConflict(['agent', 'contact', 'ask_or_delegate'])
        .ignore();
    }
  }
}

// ==================== AGENTS ====================

router.get('/agents', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const baseQuery = db('agents')
      .leftJoin('llms', 'agents.llm', 'llms.id')
      .modify((qb) => {
        if (search) {
          qb.where((sub) => {
            sub.where('agents.name', 'like', `%${search}%`).orWhere('agents.description', 'like', `%${search}%`);
          });
        }
      });

    const countRow = await baseQuery.clone().count<{ total: number }>('agents.id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery
      .clone()
      .select('agents.*', 'llms.display_name as llm_name')
      .orderBy('agents.id', 'desc')
      .limit(pageSize)
      .offset(offset);

    const hydrated = await Promise.all(rows.map(hydrateAgent));
    res.json({
      data: hydrated,
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/agents/:id', async (req, res, next) => {
  try {
    const row = await db('agents')
      .leftJoin('llms', 'agents.llm', 'llms.id')
      .where('agents.id', Number(req.params.id))
      .select('agents.*', 'llms.display_name as llm_name')
      .first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    res.json(await hydrateAgent(row));
  } catch (err) {
    next(err);
  }
});

router.post('/agents', async (req, res, next) => {
  try {
    const parsed = agentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    await assertNormalLlm(parsed.data.llm);

    const { tool_ids, mcp_links, skill_ids, contacts, ...agentCols } = parsed.data;
    const [id] = await db('agents').insert(agentCols);
    await syncAgentRelations(id, parsed.data);

    const created = await db('agents')
      .leftJoin('llms', 'agents.llm', 'llms.id')
      .where('agents.id', id)
      .select('agents.*', 'llms.display_name as llm_name')
      .first();
    res.status(201).json(await hydrateAgent(created));
  } catch (err) {
    res.status(400).json({ error: { code: 'AGENT_ERROR', message: (err as Error).message } });
  }
});

router.put('/agents/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('agents').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });

    const parsed = agentSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    if (parsed.data.llm !== undefined) {
      await assertNormalLlm(parsed.data.llm);
    }

    const { tool_ids, mcp_links, skill_ids, contacts, ...agentCols } = parsed.data;
    if (Object.keys(agentCols).length > 0) {
      await db('agents').where({ id }).update({ ...agentCols, updated_at: db.fn.now() });
    }
    await syncAgentRelations(id, parsed.data as z.infer<typeof agentSchema>);

    const updated = await db('agents')
      .leftJoin('llms', 'agents.llm', 'llms.id')
      .where('agents.id', id)
      .select('agents.*', 'llms.display_name as llm_name')
      .first();
    res.json(await hydrateAgent(updated));
  } catch (err) {
    res.status(400).json({ error: { code: 'AGENT_ERROR', message: (err as Error).message } });
  }
});

router.delete('/agents/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('agents').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    if (existing.is_system) {
      return res.status(400).json({ error: { code: 'PROTECTED_AGENT', message: 'Protected system agent cannot be deleted.' } });
    }
    await db('agents').where({ id }).delete();
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.post('/agents/:id/preview-prompt', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const teamId = req.body?.teamId ? Number(req.body.teamId) : null;
    let teamContext: Parameters<typeof buildAgentSystemPrompt>[0]['teamContext'] = null;

    if (teamId) {
      const team = await db('teams').where({ id: teamId }).first();
      if (team) {
        const workers = await db('teams_agents')
          .join('agents', 'teams_agents.agent', 'agents.id')
          .where('teams_agents.team', team.id)
          .select('agents.id', 'agents.name', 'agents.description');
        teamContext = {
          id: team.id,
          name: team.name,
          type: team.type,
          role_instructions:
            team.type === 'Hierarchical' && team.leader_agent === id
              ? 'Leader Agent coordinating team workers.'
              : `Team member operating in ${team.type} mode.`,
          overrideWorkers: team.type === 'Hierarchical' && team.leader_agent !== id ? [] : workers,
          excludeCoworkers: team.type === 'Hierarchical' && team.leader_agent !== id,
        };
      }
    }

    const preview = await buildAgentSystemPrompt({
      agentId: id,
      teamContext,
      compactedHistory: typeof req.body?.compactedHistory === 'string' ? req.body.compactedHistory : null,
    });
    res.json(preview);
  } catch (err) {
    next(err);
  }
});

router.get('/agents/:id/export', async (req, res, next) => {
  try {
    const row = await db('agents').where({ id: Number(req.params.id) }).first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const hydrated = await hydrateAgent(row);
    const llm = await db('llms').where({ id: row.llm }).first();

    res.json({
      format: 'ai-teams-agent-v1',
      exported_at: new Date().toISOString(),
      agent: {
        name: hydrated.name,
        description: hydrated.description,
        llm_id_hint: llm?.llm_id,
        directions: hydrated.directions,
        output_schema: hydrated.output_schema,
        output_type: hydrated.output_type,
        output_directions: hydrated.output_directions,
        max_output: hydrated.max_output,
        temperature: hydrated.temperature,
        note: hydrated.note,
        tool_names: hydrated.tools.map((t: { name: string }) => t.name),
        skills: hydrated.skills,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/agents/import', async (req, res, next) => {
  try {
    const payload = req.body?.agent || req.body;
    const targetLlmId = req.body?.llm_id ? Number(req.body.llm_id) : (await db('llms').where({ type: 'normal' }).first())?.id;
    if (!targetLlmId) {
      return res.status(400).json({ error: { code: 'NO_NORMAL_LLM', message: 'Create a normal LLM before importing agents.' } });
    }
    await assertNormalLlm(targetLlmId);

    const uniqueName = (await db('agents').where({ name: payload.name }).first())
      ? `${payload.name} (Imported ${Date.now().toString().slice(-4)})`
      : payload.name;

    const [agentId] = await db('agents').insert({
      name: uniqueName,
      description: payload.description ?? null,
      llm: targetLlmId,
      directions: payload.directions ?? null,
      output_schema: payload.output_schema ?? null,
      output_type: payload.output_type === 'json' ? 'json' : 'text',
      output_directions: payload.output_directions ?? null,
      max_output: payload.max_output ?? null,
      temperature: Number(payload.temperature ?? 0.6),
      note: payload.note ?? null,
    });

    if (Array.isArray(payload.tool_names)) {
      const matchedTools = await db('tools').whereIn('name', payload.tool_names).select('id');
      for (const t of matchedTools) {
        await db('agents_tools').insert({ agent: agentId, tool: t.id }).onConflict(['agent', 'tool']).ignore();
      }
    }

    const created = await db('agents').where({ id: agentId }).first();
    res.status(201).json(await hydrateAgent(created));
  } catch (err) {
    next(err);
  }
});

// ==================== TEAMS ====================

async function hydrateTeam(row: Record<string, unknown>) {
  const workers = await db('teams_agents')
    .join('agents', 'teams_agents.agent', 'agents.id')
    .where('teams_agents.team', Number(row.id))
    .orderBy('teams_agents.order_index', 'asc')
    .select(
      'teams_agents.agent',
      'agents.name as agent_name',
      'agents.description as agent_description',
      'teams_agents.order_index'
    );

  return { ...row, workers };
}

const teamSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().nullable().optional(),
    type: z.enum(['Sequential', 'Hierarchical', 'Autonomous']),
    leader_agent: z.number().int().positive().nullable().optional(),
    max_turns: z.number().int().min(1).max(100).optional().default(20),
    max_handoffs: z.number().int().min(1).max(50).optional().default(12),
    workers: z
      .array(z.object({ agent: z.number().int().positive(), order_index: z.number().int().min(0).optional() }))
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'Hierarchical' && !val.leader_agent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leader_agent'],
        message: 'Hierarchical teams require a leader_agent.',
      });
    }
    if (val.type !== 'Hierarchical' && val.leader_agent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['leader_agent'],
        message: 'Only Hierarchical teams can have a leader_agent.',
      });
    }
    if (val.leader_agent && val.workers?.some((w) => w.agent === val.leader_agent)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['workers'],
        message: 'Leader agent cannot also be added as a worker agent.',
      });
    }
  });

router.get('/teams', async (req, res, next) => {
  try {
    const { page, pageSize, search, offset } = parsePaginationParams(req.query as Record<string, unknown>);
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : '';

    const baseQuery = db('teams')
      .leftJoin('agents as leader', 'teams.leader_agent', 'leader.id')
      .modify((qb) => {
        if (search) {
          qb.where((sub) => {
            sub.where('teams.name', 'like', `%${search}%`).orWhere('teams.description', 'like', `%${search}%`);
          });
        }
        if (typeFilter) qb.andWhere('teams.type', typeFilter);
      });

    const countRow = await baseQuery.clone().count<{ total: number }>('teams.id as total').first();
    const total = Number(countRow?.total || 0);
    const rows = await baseQuery
      .clone()
      .select('teams.*', 'leader.name as leader_agent_name')
      .orderBy('teams.id', 'desc')
      .limit(pageSize)
      .offset(offset);

    res.json({
      data: await Promise.all(rows.map(hydrateTeam)),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/teams/:id', async (req, res, next) => {
  try {
    const row = await db('teams')
      .leftJoin('agents as leader', 'teams.leader_agent', 'leader.id')
      .where('teams.id', Number(req.params.id))
      .select('teams.*', 'leader.name as leader_agent_name')
      .first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Team not found' } });
    res.json(await hydrateTeam(row));
  } catch (err) {
    next(err);
  }
});

router.post('/teams', async (req, res, next) => {
  try {
    const parsed = teamSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }
    const { workers, ...teamCols } = parsed.data;
    const [id] = await db('teams').insert({
      ...teamCols,
      leader_agent: teamCols.type === 'Hierarchical' ? teamCols.leader_agent ?? null : null,
    });

    if (workers) {
      for (let i = 0; i < workers.length; i++) {
        await db('teams_agents')
          .insert({ team: id, agent: workers[i].agent, order_index: workers[i].order_index ?? i })
          .onConflict(['team', 'agent'])
          .ignore();
      }
    }

    const created = await db('teams')
      .leftJoin('agents as leader', 'teams.leader_agent', 'leader.id')
      .where('teams.id', id)
      .select('teams.*', 'leader.name as leader_agent_name')
      .first();
    res.status(201).json(await hydrateTeam(created));
  } catch (err) {
    res.status(400).json({ error: { code: 'TEAM_ERROR', message: (err as Error).message } });
  }
});

router.put('/teams/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await db('teams').where({ id }).first();
    if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Team not found' } });

    const merged = {
      name: req.body.name ?? existing.name,
      description: req.body.description !== undefined ? req.body.description : existing.description,
      type: req.body.type ?? existing.type,
      leader_agent: req.body.leader_agent !== undefined ? req.body.leader_agent : existing.leader_agent,
      max_turns: req.body.max_turns ?? existing.max_turns,
      max_handoffs: req.body.max_handoffs ?? existing.max_handoffs,
      workers: req.body.workers,
    };

    const parsed = teamSchema.safeParse(merged);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
    }

    const { workers, ...teamCols } = parsed.data;
    await db('teams').where({ id }).update({
      ...teamCols,
      leader_agent: teamCols.type === 'Hierarchical' ? teamCols.leader_agent ?? null : null,
      updated_at: db.fn.now(),
    });

    if (workers !== undefined) {
      await db('teams_agents').where({ team: id }).delete();
      for (let i = 0; i < workers.length; i++) {
        await db('teams_agents')
          .insert({ team: id, agent: workers[i].agent, order_index: workers[i].order_index ?? i })
          .onConflict(['team', 'agent'])
          .ignore();
      }
    }

    const updated = await db('teams')
      .leftJoin('agents as leader', 'teams.leader_agent', 'leader.id')
      .where('teams.id', id)
      .select('teams.*', 'leader.name as leader_agent_name')
      .first();
    res.json(await hydrateTeam(updated));
  } catch (err) {
    res.status(400).json({ error: { code: 'TEAM_ERROR', message: (err as Error).message } });
  }
});

router.delete('/teams/:id', async (req, res, next) => {
  try {
    const deleted = await db('teams').where({ id: Number(req.params.id) }).delete();
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Team not found' } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

router.get('/teams/:id/export', async (req, res, next) => {
  try {
    const row = await db('teams').where({ id: Number(req.params.id) }).first();
    if (!row) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Team not found' } });
    const hydrated = await hydrateTeam(row);
    res.json({
      format: 'ai-teams-team-v1',
      exported_at: new Date().toISOString(),
      team: hydrated,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/teams/import', async (req, res, next) => {
  try {
    const payload = req.body?.team || req.body;
    const uniqueName = (await db('teams').where({ name: payload.name }).first())
      ? `${payload.name} (Imported ${Date.now().toString().slice(-4)})`
      : payload.name;

    const [teamId] = await db('teams').insert({
      name: uniqueName,
      description: payload.description ?? null,
      type: payload.type || 'Sequential',
      leader_agent: payload.type === 'Hierarchical' ? payload.leader_agent ?? null : null,
      max_turns: Number(payload.max_turns ?? 20),
      max_handoffs: Number(payload.max_handoffs ?? 12),
    });

    if (Array.isArray(payload.workers)) {
      for (let i = 0; i < payload.workers.length; i++) {
        const w = payload.workers[i];
        const exists = await db('agents').where({ id: w.agent }).first();
        if (exists) {
          await db('teams_agents')
            .insert({ team: teamId, agent: w.agent, order_index: w.order_index ?? i })
            .onConflict(['team', 'agent'])
            .ignore();
        }
      }
    }

    const created = await db('teams').where({ id: teamId }).first();
    res.status(201).json(await hydrateTeam(created));
  } catch (err) {
    next(err);
  }
});

export default router;
