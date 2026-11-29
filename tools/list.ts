import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const schema = z.object({
  path: z.string().default('.'),
  recursive: z.boolean().optional().default(false),
});

function walkDir(dir: string, base: string, recursive: boolean, depth = 0): string[] {
  if (depth > 3) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full) || entry.name;
    results.push(entry.isDirectory() ? `${rel}/` : rel);
    if (recursive && entry.isDirectory() && results.length < 250) {
      results.push(...walkDir(full, base, true, depth + 1));
    }
    if (results.length >= 250) break;
  }
  return results;
}

const tool: ToolDefinition<typeof schema> = {
  name: 'list',
  description: 'List files and directories at a path inside the configured workspace.',
  inputsSchema: schema,
  require_approval: false,
  async execu(ctx, input) {
    const absDir = resolveWorkspacePath(ctx.workspaceRoot, input.path);
    if (!fs.existsSync(absDir)) {
      throw new Error(`Directory not found: ${input.path}`);
    }
    if (!fs.statSync(absDir).isDirectory()) {
      throw new Error(`Path "${input.path}" is not a directory; use read_file instead.`);
    }
    const items = walkDir(absDir, absDir, input.recursive);
    return { path: input.path, count: items.length, entries: items };
  },
};

export default tool;
