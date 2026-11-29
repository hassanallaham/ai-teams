import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  request: z.string().min(1, 'Memory query or storage instruction is required'),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'remind_me',
  description:
    'Ask the dedicated memories_agent to recall, store, update, or soft-delete persistent memories on your behalf.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    if (!ctx.invokeMemoriesAgent) {
      throw new Error('memories_agent bridge is not available in this context.');
    }
    const response = await ctx.invokeMemoriesAgent(input.request);
    return { memories_agent_response: response };
  },
};

export default tool;
