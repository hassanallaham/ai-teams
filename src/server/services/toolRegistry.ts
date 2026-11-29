import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import chokidar, { FSWatcher } from 'chokidar';
import { z } from 'zod';
import { db } from '../db/connection';
import { ToolContext, ToolDefinition } from '../tools/toolContract';

const TOOLS_DIR = path.resolve(process.cwd(), 'tools');
const loadedTools = new Map<string, ToolDefinition>();
let watcher: FSWatcher | null = null;

const BUILTIN_TOOL_NAMES = new Set([
  'delegate',
  'ask',
  'send_message',
  'bash',
  'read_file',
  'list',
  'update_file',
  'find_in_file',
  'replace_in_file',
  'fetch_url',
  'search_web',
  'create_subagent',
  'add_memory',
  'search_memories',
  'update_memory',
  'delete_memory',
  'remind_me',
]);

/**
 * Safely converts a Zod schema into a JSON Schema object using Zod v4's built-in helper
 * with a resilient fallback if conversion fails for custom refinements.
 */
export function zodToJsonSchemaSafe(schema: z.ZodTypeAny): Record<string, unknown> {
  try {
    const toJson = (z as unknown as { toJSONSchema?: (s: z.ZodTypeAny) => Record<string, unknown> }).toJSONSchema;
    if (typeof toJson === 'function') {
      const generated = toJson(schema);
      delete generated.$schema;
      return generated;
    }
  } catch {
    // fallback below
  }
  return { type: 'object', properties: {} };
}

/**
 * Imports a single tool file cleanly (bypassing module cache via timestamp query on reload)
 * and registers it in memory and SQLite.
 */
async function loadAndUpsertToolFile(filePath: string): Promise<void> {
  const ext = path.extname(filePath);
  if (ext !== '.ts' && ext !== '.js' && ext !== '.mjs') return;

  try {
    const fileUrl = `${pathToFileURL(filePath).href}?t=${Date.now()}`;
    const mod = await import(fileUrl);
    const def: ToolDefinition | undefined = mod.default || mod.tool;
    if (!def || typeof def.name !== 'string' || typeof def.execu !== 'function' || !def.inputsSchema) {
      console.warn(`[tools] Skipping invalid tool module: ${filePath}`);
      return;
    }

    loadedTools.set(def.name, def);
    const jsonSchema = zodToJsonSchemaSafe(def.inputsSchema);
    const source = BUILTIN_TOOL_NAMES.has(def.name) ? 'builtin' : 'custom_file';

    await db('tools')
      .insert({
        name: def.name,
        description: def.description || '',
        source,
        file_path: path.relative(process.cwd(), filePath),
        require_approval: Boolean(def.require_approval),
        inputs_schema_json: JSON.stringify(jsonSchema),
        is_active: 1,
        updated_at: db.fn.now(),
      })
      .onConflict('name')
      .merge({
        description: def.description || '',
        source,
        file_path: path.relative(process.cwd(), filePath),
        require_approval: Boolean(def.require_approval),
        inputs_schema_json: JSON.stringify(jsonSchema),
        is_active: 1,
        updated_at: db.fn.now(),
      });
  } catch (err) {
    console.error(`[tools] Failed loading ${filePath}:`, (err as Error).message);
  }
}

/**
 * Full directory sync: loads all valid tool modules in /tools and soft-deactivates
 * any DB tools whose files no longer exist on disk (preserving foreign-key history).
 */
export async function syncToolsDirectory(): Promise<{ synced: number; deactivated: number }> {
  if (!fs.existsSync(TOOLS_DIR)) {
    fs.mkdirSync(TOOLS_DIR, { recursive: true });
  }

  const files = fs.readdirSync(TOOLS_DIR).filter((f) => /\.(ts|js|mjs)$/.test(f));
  const seenNames = new Set<string>();

  for (const file of files) {
    const absPath = path.join(TOOLS_DIR, file);
    await loadAndUpsertToolFile(absPath);
  }

  for (const name of loadedTools.keys()) {
    seenNames.add(name);
  }

  // Soft-deactivate DB rows missing from disk (only if file_path was removed)
  const dbRows = await db('tools').select('id', 'name', 'file_path', 'is_active');
  let deactivated = 0;
  for (const row of dbRows) {
    const fullPath = row.file_path ? path.resolve(process.cwd(), row.file_path) : null;
    if ((!fullPath || !fs.existsSync(fullPath)) && !seenNames.has(row.name)) {
      if (row.is_active) {
        await db('tools').where({ id: row.id }).update({ is_active: 0, updated_at: db.fn.now() });
        loadedTools.delete(row.name);
        deactivated += 1;
      }
    }
  }

  return { synced: loadedTools.size, deactivated };
}

/**
 * Starts chokidar file watching on /tools so new/modified/deleted tools stay synced live.
 */
export function startToolsWatcher(): void {
  if (watcher) return;
  if (!fs.existsSync(TOOLS_DIR)) {
    fs.mkdirSync(TOOLS_DIR, { recursive: true });
  }

  watcher = chokidar.watch(TOOLS_DIR, {
    ignoreInitial: true,
    depth: 0,
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
  });

  watcher.on('add', (filePath) => {
    void loadAndUpsertToolFile(filePath);
  });
  watcher.on('change', (filePath) => {
    void loadAndUpsertToolFile(filePath);
  });
  watcher.on('unlink', () => {
    void syncToolsDirectory();
  });
}

export function getLoadedTool(name: string): ToolDefinition | undefined {
  return loadedTools.get(name);
}

/**
 * Executes a local tool using the deterministic 8-step lifecycle required by SRS FR-3.3:
 * 1. Availability check -> 2. Zod validation -> 3. Parse -> 4. Approval gate ->
 * 5. pre() -> 6. execu() -> 7. after() -> 8. Return structured outcome.
 */
export async function executeLocalToolPipeline(params: {
  toolName: string;
  rawArgs: unknown;
  permittedToolNames: string[];
  ctx: ToolContext;
  requestApproval?: (toolName: string, parsedArgs: Record<string, unknown>) => Promise<{
    approved: boolean;
    feedback?: string;
  }>;
}): Promise<{ ok: boolean; rejected?: boolean; output: string }> {
  const { toolName, rawArgs, permittedToolNames, ctx, requestApproval } = params;

  // Step 1: Availability & permission verification
  const tool = loadedTools.get(toolName);
  if (!tool || !permittedToolNames.includes(toolName)) {
    return {
      ok: false,
      output: JSON.stringify({
        error: `Tool "${toolName}" is not available to agent "${ctx.agentName}". Do not invent tools.`,
        available_tools: permittedToolNames,
      }),
    };
  }

  // Step 2 & 3: Zod input validation & parsing
  const parsed = tool.inputsSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      output: JSON.stringify({
        error: `Validation failed for tool "${toolName}".`,
        validation_errors: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
        expected_schema: zodToJsonSchemaSafe(tool.inputsSchema),
      }),
    };
  }

  const parsedInput = parsed.data;

  // Step 4: Human Approval Gate
  if (tool.require_approval && requestApproval) {
    const decision = await requestApproval(toolName, parsedInput as Record<string, unknown>);
    if (!decision.approved) {
      return {
        ok: false,
        rejected: true,
        output: JSON.stringify({
          status: 'prevented_by_user',
          message:
            decision.feedback && decision.feedback.trim().length > 0
              ? decision.feedback.trim()
              : `The user prevented execution of tool "${toolName}".`,
        }),
      };
    }
  }

  // Steps 5, 6, 7, 8: pre -> execu -> after -> serialized result
  try {
    if (tool.pre) {
      await tool.pre(ctx, parsedInput);
    }
    let result = await tool.execu(ctx, parsedInput);
    if (tool.after) {
      result = await tool.after(ctx, parsedInput, result);
    }
    return {
      ok: true,
      output: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
    };
  } catch (err) {
    return {
      ok: false,
      output: JSON.stringify({
        error: `Tool "${toolName}" execution failed: ${(err as Error).message}`,
      }),
    };
  }
}
