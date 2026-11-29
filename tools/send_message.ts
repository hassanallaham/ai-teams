import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  target: z.string().min(1, 'Recipient agent name or "all" is required'),
  visibility: z.enum(['private', 'public']).default('public'),
  content: z.string().min(1, 'Message content is required'),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'send_message',
  description:
    'Send a private message (only recipient reads) or public message (all team agents read) to a teammate or "all" in Autonomous teams.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    if (!ctx.sendTeamMessage) {
      throw new Error('Team messaging is only active during multi-agent team sessions.');
    }
    const resolvedVisibility =
      input.target.toLowerCase() === 'all'
        ? 'public_broadcast'
        : input.visibility === 'private'
          ? 'private'
          : 'public_directed';

    const status = await ctx.sendTeamMessage({
      target: input.target,
      visibility: resolvedVisibility,
      content: input.content,
    });
    return { target: input.target, visibility: resolvedVisibility, status };
  },
};

export default tool;
