import { z } from 'zod';
import { db } from '../src/server/db/connection';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  id: z.number().int().positive('Memory id is required'),
  target_agent_id: z.number().int().positive().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'delete_memory',
  description: 'Soft-delete a memory record by setting deleted_at (never removes the row permanently).',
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
    await db('memories').where({ id: input.id }).update({
      deleted_at: db.fn.now(),
      updated_at: db.fn.now(),
    });
    return { id: input.id, soft_deleted: true };
  },
};

export default tool;
