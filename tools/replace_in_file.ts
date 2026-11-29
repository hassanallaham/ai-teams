import fs from 'fs';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const schema = z.object({
  path: z.string().min(1, 'File path is required'),
  find: z.string().min(1, 'Search text is required'),
  replace: z.string(),
  all: z.boolean().optional().default(true),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'replace_in_file',
  description: 'Find and replace exact text inside a workspace file (requires approval).',
  inputsSchema: schema,
  require_approval: true,
  async execu(ctx, input) {
    const absPath = resolveWorkspacePath(ctx.workspaceRoot, input.path);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found: ${input.path}`);
    }
    if (fs.statSync(absPath).isDirectory()) {
      throw new Error(`Path "${input.path}" is a directory; provide a file path.`);
    }
    const original = fs.readFileSync(absPath, 'utf-8');
    if (!original.includes(input.find)) {
      return { path: input.path, replacements: 0, message: 'Target text not found in file.' };
    }
    let count = 0;
    const updated = input.all
      ? original.split(input.find).join(input.replace)
      : original.replace(input.find, input.replace);

    if (input.all) {
      count = original.split(input.find).length - 1;
    } else {
      count = 1;
    }

    fs.writeFileSync(absPath, updated, 'utf-8');
    return { path: input.path, replacements: count };
  },
};

export default tool;
