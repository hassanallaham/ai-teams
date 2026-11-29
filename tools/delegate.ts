import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  agent: z.string().min(1, 'Target agent name is required'),
  task: z.string().min(1, 'Delegated task instructions are required'),
  context: z.string().optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'delegate',
  description: 'Delegate a specific task to another agent in your contacts or team roster and await its result.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    if (!ctx.invokeContact) {
      throw new Error('Delegation runtime handler is not available in this context.');
    }
    const prompt = input.context ? `${input.task}\n\nAdditional Context:\n${input.context}` : input.task;
    const response = await ctx.invokeContact({
      targetAgentName: input.agent,
      mode: 'delegate',
      prompt,
    });
    return { target_agent: input.agent, status: 'completed', response };
  },
};

export default tool;
