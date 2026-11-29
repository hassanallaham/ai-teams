import fs from 'fs';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const schema = z.object({
  path: z.string().min(1, 'File path is required'),
  query: z.string().min(1, 'Search query is required'),
  is_regex: z.boolean().optional().default(false),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'find_in_file',
  description: 'Find matching lines for a keyword or regular expression inside a workspace file.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const absPath = resolveWorkspacePath(ctx.workspaceRoot, input.path);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found: ${input.path}`);
    }
    if (fs.statSync(absPath).isDirectory()) {
      throw new Error(`Path "${input.path}" is a directory; provide a file path.`);
    }
    const lines = fs.readFileSync(absPath, 'utf-8').split(/\r?\n/);
    let regex: RegExp | null = null;
    if (input.is_regex) {
      try {
        regex = new RegExp(input.query, 'i');
      } catch (err) {
        throw new Error(`Invalid regular expression "${input.query}": ${(err as Error).message}`);
      }
    }
    const matches: Array<{ line: number; text: string }> = [];

    lines.forEach((line, idx) => {
      const matched = regex ? regex.test(line) : line.toLowerCase().includes(input.query.toLowerCase());
      if (matched && matches.length < 100) {
        matches.push({ line: idx + 1, text: line });
      }
    });

    return { path: input.path, query: input.query, match_count: matches.length, matches };
  },
};

export default tool;
