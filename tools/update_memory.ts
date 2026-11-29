import { z } from 'zod';
import { db } from '../src/server/db/connection';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  id: z.number().int().positive('Memory id is required'),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  memo: z.string().min(1).optional(),
  target_agent_id: z.number().int().positive().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'update_memory',
  description: 'Update an existing active memory by ID.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const ownerAgentId = ctx.agentName === 'memories_agent' && input.target_agent_id ? input.target_agent_id : ctx.agentId;
    const existing = await db('memories')
      .where({ id: input.id, agent: ownerAgentId })
      .whereNull('deleted_at')
      .first();
    if (!existing) {
      throw new Error(`Active memory #${input.id} not found for agent ${ownerAgentId}`);
    }

    const updates: Record<string, unknown> = { updated_at: db.fn.now() };
    if (input.category !== undefined) updates.category = input.category;
    if (input.tags !== undefined) updates.tags = JSON.stringify(input.tags);
    if (input.memo !== undefined) updates.memo = input.memo;

    await db('memories').where({ id: input.id }).update(updates);
    const updated = await db('memories').where({ id: input.id }).first();
    return {
      id: updated.id,
      category: updated.category,
      tags: JSON.parse(updated.tags || '[]'),
      memo: updated.memo,
    };
  },
};

export default tool;
