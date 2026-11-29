import fs from 'fs';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const schema = z.object({
  path: z.string().min(1, 'File path is required'),
  start_line: z.number().int().min(1).optional(),
  end_line: z.number().int().min(1).optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'read_file',
  description: 'Read all or a specific line range of a file inside the workspace.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const absPath = resolveWorkspacePath(ctx.workspaceRoot, input.path);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found: ${input.path}`);
    }
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      throw new Error(`Path "${input.path}" is a directory; use list instead.`);
    }
    if (input.start_line !== undefined && input.end_line !== undefined && input.start_line > input.end_line) {
      throw new Error(`Invalid line range: start_line (${input.start_line}) cannot exceed end_line (${input.end_line}).`);
    }
    const raw = fs.readFileSync(absPath, 'utf-8');
    const lines = raw.length === 0 ? [] : raw.split(/\r?\n/);
    const totalLines = lines.length;
    if (totalLines === 0) {
      return { path: input.path, total_lines: 0, start_line: 0, end_line: 0, content: '' };
    }
    const start = Math.max(1, input.start_line ?? 1);
    const end = Math.min(totalLines, input.end_line ?? totalLines);
    const sliced = start <= end ? lines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line}`) : [];
    return {
      path: input.path,
      total_lines: totalLines,
      start_line: start,
      end_line: end,
      content: sliced.join('\n').slice(0, 32000),
    };
  },
};

export default tool;
