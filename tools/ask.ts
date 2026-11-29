import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  agent: z.string().min(1, 'Target agent name is required'),
  question: z.string().min(1, 'Question text is required'),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'ask',
  description: 'Ask a clarifying question or request domain input from another agent in your contacts or team.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    if (!ctx.invokeContact) {
      throw new Error('Ask runtime handler is not available in this context.');
    }
    const answer = await ctx.invokeContact({
      targetAgentName: input.agent,
      mode: 'ask',
      prompt: input.question,
    });
    return { target_agent: input.agent, answer };
  },
};

export default tool;
