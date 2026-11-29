import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  name: z.string().min(2, 'Subagent name is required'),
  description: z.string().min(2, 'Subagent description is required'),
  directions: z.string().min(2, 'System directions for the subagent are required'),
  tool_names: z.array(z.string()).optional(),
  llm_id: z.number().int().positive().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'create_subagent',
  description:
    'Create a specialized subagent (bounded by max depth and parent tool permissions) to help accomplish complex subtasks.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    if (!ctx.createSubagent) {
      throw new Error('Subagent creation is only supported inside an active orchestration session.');
    }
    return ctx.createSubagent(input);
  },
};

export default tool;
