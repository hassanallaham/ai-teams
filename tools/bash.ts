import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { resolveWorkspacePath } from '../src/server/utils/security';

const execFileAsync = promisify(execFile);

const schema = z.object({
  command: z.string().min(1, 'Shell command is required'),
  cwd: z.string().optional(),
  timeout_ms: z.number().int().min(500).max(60000).optional(),
});

const tool: ToolDefinition<typeof schema> = {
  name: 'bash',
  description: 'Execute a shell command inside the configured workspace root directory (requires human approval).',
  inputsSchema: schema,
  require_approval: true,
  async pre(ctx, input) {
    if (input.cwd) {
      const dir = resolveWorkspacePath(ctx.workspaceRoot, input.cwd);
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
        throw new Error(`Working directory not found or not a directory: ${input.cwd}`);
      }
    }
  },
  async execu(ctx, input) {
    const resolvedCwd = input.cwd
      ? resolveWorkspacePath(ctx.workspaceRoot, input.cwd)
      : resolveWorkspacePath(ctx.workspaceRoot, '.');

    if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
      throw new Error(`Working directory not found or not a directory: ${input.cwd || '.'}`);
    }

    try {
      const { stdout, stderr } = await execFileAsync('bash', ['-lc', input.command], {
        cwd: resolvedCwd,
        timeout: input.timeout_ms ?? 30000,
        maxBuffer: 1024 * 1024,
      });
      return {
        exit_code: 0,
        stdout: stdout.slice(0, 16000),
        stderr: stderr.slice(0, 8000),
      };
    } catch (err: unknown) {
      const execErr = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      return {
        exit_code: execErr.code ?? 1,
        stdout: (execErr.stdout || '').slice(0, 16000),
        stderr: (execErr.stderr || execErr.message || 'Command failed').slice(0, 8000),
      };
    }
  },
};

export default tool;
