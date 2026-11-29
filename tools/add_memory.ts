import { z } from 'zod';
import { db } from '../src/server/db/connection';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  memo: z.string().min(1, 'Memory text (memo) is required'),
  target_agent_id: z.number().int().positive().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'add_memory',
  description: 'Create a persistent memory record with optional category and tags.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const ownerAgentId = ctx.agentName === 'memories_agent' && input.target_agent_id ? input.target_agent_id : ctx.agentId;
    const tagsJson = JSON.stringify(input.tags ?? []);
    const [id] = await db('memories').insert({
      agent: ownerAgentId,
      category: input.category ?? null,
      tags: tagsJson,
      memo: input.memo,
      deleted_at: null,
    });
    return { id, agent: ownerAgentId, category: input.category ?? null, tags: input.tags ?? [], memo: input.memo };
  },
};

export default tool;
