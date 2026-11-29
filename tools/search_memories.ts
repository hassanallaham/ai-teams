import { z } from 'zod';
import { db } from '../src/server/db/connection';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  category: z.string().optional(),
  tag: z.string().optional(),
  keyword: z.string().optional(),
  limit: z.number().int().min(1).max(50).optional().default(10),
  target_agent_id: z.number().int().positive().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'search_memories',
  description: 'Search active (non-deleted) memories by category, tag, or keyword.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const ownerAgentId = input.target_agent_id ?? ctx.agentId;
    let query = db('memories').where({ agent: ownerAgentId }).whereNull('deleted_at');

    if (input.category) {
      query = query.andWhere('category', 'like', `%${input.category}%`);
    }
    if (input.tag) {
      query = query.andWhere('tags', 'like', `%${input.tag}%`);
    }
    if (input.keyword) {
      query = query.andWhere((qb) => {
        qb.where('memo', 'like', `%${input.keyword}%`).orWhere('category', 'like', `%${input.keyword}%`);
      });
    }

    const rows = await query.orderBy('updated_at', 'desc').limit(input.limit ?? 10);
    return {
      count: rows.length,
      memories: rows.map((r) => ({
        id: r.id,
        category: r.category,
        tags: JSON.parse(r.tags || '[]'),
        memo: r.memo,
        updated_at: r.updated_at,
      })),
    };
  },
};

export default tool;
