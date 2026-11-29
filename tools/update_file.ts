import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const schema = z.object({
  path: z.string().min(1, 'File path is required'),
  content: z.string(),
  start_line: z.number().int().min(1).optional(),
  end_line: z.number().int().min(1).optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'update_file',
  description: 'Create, overwrite, or update a specific line range of a file in the workspace (requires approval).',
  inputsSchema: schema,
  require_approval: true,
  async execu(ctx, input) {
    const absPath = resolveWorkspacePath(ctx.workspaceRoot, input.path);
    const parent = path.dirname(absPath);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }

    if (input.start_line !== undefined && fs.existsSync(absPath)) {
      const existing = fs.readFileSync(absPath, 'utf-8').split(/\r?\n/);
      const startIdx = Math.max(0, input.start_line - 1);
      const endIdx = input.end_line !== undefined ? Math.max(startIdx, input.end_line - 1) : startIdx;
      const replacementLines = input.content.split(/\r?\n/);
      existing.splice(startIdx, endIdx - startIdx + 1, ...replacementLines);
      fs.writeFileSync(absPath, existing.join('\n'), 'utf-8');
      return { path: input.path, updated_lines: [input.start_line, endIdx + 1], total_lines: existing.length };
    }

    fs.writeFileSync(absPath, input.content, 'utf-8');
    return { path: input.path, bytes_written: Buffer.byteLength(input.content, 'utf-8') };
  },
};

export default tool;
