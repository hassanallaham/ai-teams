import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  executeLocalToolPipeline,
  getLoadedTool,
  syncToolsDirectory,
} from '../src/server/services/toolRegistry';
import { ToolContext } from '../src/server/tools/toolContract';
import { db, ensureTestDbReady } from './helpers/testApp';

const EXPECTED_TOOLS = [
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
];

describe('Agent Tools & 8-Step Execution Pipeline', () => {
  const workspaceRoot = process.cwd();
  const sandboxRel = '.vitest_tools_sandbox';
  const sandboxAbs = path.resolve(workspaceRoot, sandboxRel);
  const sampleRel = `${sandboxRel}/sample.txt`;
  let baseCtx: ToolContext;

  beforeAll(async () => {
    await ensureTestDbReady();
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    baseCtx = {
      sessionId: 0,
      agentId: analyst.id,
      agentName: analyst.name,
      teamId: 0,
      teamType: 'Hierarchical',
      workspaceRoot,
      subagentDepth: 0,
    };
  });

  afterAll(() => {
    if (fs.existsSync(sandboxAbs)) {
      fs.rmSync(sandboxAbs, { recursive: true, force: true });
    }
  });

  it('registers all 17 pre-made tools with valid JSON schemas', async () => {
    const res = await syncToolsDirectory();
    expect(res.synced).toBeGreaterThanOrEqual(17);
    for (const name of EXPECTED_TOOLS) {
      expect(getLoadedTool(name)).toBeTruthy();
      const row = await db('tools').where({ name, is_active: 1 }).first();
      expect(row).toBeTruthy();
      const schema = JSON.parse(row.inputs_schema_json);
      expect(schema.type).toBe('object');
    }
  });

  it('enforces Step 1 tool availability and Step 2 Zod validation errors', async () => {
    const unauthorized = await executeLocalToolPipeline({
      toolName: 'bash',
      rawArgs: { command: 'echo hi' },
      permittedToolNames: ['list'],
      ctx: baseCtx,
    });
    expect(unauthorized.ok).toBe(false);
    expect(unauthorized.output).toContain('not available to agent');

    const invalid = await executeLocalToolPipeline({
      toolName: 'read_file',
      rawArgs: { start_line: 0 },
      permittedToolNames: ['read_file'],
      ctx: baseCtx,
    });
    expect(invalid.ok).toBe(false);
    const parsed = JSON.parse(invalid.output);
    expect(parsed.validation_errors.length).toBeGreaterThan(0);
    expect(parsed.expected_schema).toBeTruthy();
  });

  it('enforces Step 4 human approval gate for reject with feedback and approve', async () => {
    const rejected = await executeLocalToolPipeline({
      toolName: 'bash',
      rawArgs: { command: 'echo denied' },
      permittedToolNames: ['bash'],
      ctx: baseCtx,
      requestApproval: async () => ({ approved: false, feedback: 'Use read_file instead.' }),
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.rejected).toBe(true);
    expect(rejected.output).toContain('Use read_file instead.');

    const approved = await executeLocalToolPipeline({
      toolName: 'bash',
      rawArgs: { command: 'echo approval_ok' },
      permittedToolNames: ['bash'],
      ctx: baseCtx,
      requestApproval: async () => ({ approved: true }),
    });
    expect(approved.ok).toBe(true);
    const out = JSON.parse(approved.output);
    expect(out.exit_code).toBe(0);
    expect(out.stdout).toContain('approval_ok');
  });

  it('runs update_file, read_file, list, find_in_file, replace_in_file, and bash safely within workspace', async () => {
    const createRes = await executeLocalToolPipeline({
      toolName: 'update_file',
      rawArgs: { path: sampleRel, content: 'alpha one\nbeta two\ngamma three' },
      permittedToolNames: ['update_file'],
      ctx: baseCtx,
    });
    expect(createRes.ok).toBe(true);

    const patchRes = await executeLocalToolPipeline({
      toolName: 'update_file',
      rawArgs: { path: sampleRel, content: 'BETA TWO UPDATED', start_line: 2, end_line: 2 },
      permittedToolNames: ['update_file'],
      ctx: baseCtx,
    });
    expect(patchRes.ok).toBe(true);

    const readRes = await executeLocalToolPipeline({
      toolName: 'read_file',
      rawArgs: { path: sampleRel, start_line: 2, end_line: 3 },
      permittedToolNames: ['read_file'],
      ctx: baseCtx,
    });
    expect(readRes.ok).toBe(true);
    expect(JSON.parse(readRes.output).content).toContain('2: BETA TWO UPDATED');

    const traversal = await executeLocalToolPipeline({
      toolName: 'read_file',
      rawArgs: { path: '../../etc/passwd' },
      permittedToolNames: ['read_file'],
      ctx: baseCtx,
    });
    expect(traversal.ok).toBe(false);
    expect(traversal.output).toContain('Access denied');

    const listRes = await executeLocalToolPipeline({
      toolName: 'list',
      rawArgs: { path: sandboxRel, recursive: true },
      permittedToolNames: ['list'],
      ctx: baseCtx,
    });
    expect(listRes.ok).toBe(true);
    expect(JSON.parse(listRes.output).entries).toContain('sample.txt');

    const findRes = await executeLocalToolPipeline({
      toolName: 'find_in_file',
      rawArgs: { path: sampleRel, query: '^gamma\\s+three$', is_regex: true },
      permittedToolNames: ['find_in_file'],
      ctx: baseCtx,
    });
    expect(findRes.ok).toBe(true);
    expect(JSON.parse(findRes.output).match_count).toBe(1);

    const badRegex = await executeLocalToolPipeline({
      toolName: 'find_in_file',
      rawArgs: { path: sampleRel, query: '[unclosed', is_regex: true },
      permittedToolNames: ['find_in_file'],
      ctx: baseCtx,
    });
    expect(badRegex.ok).toBe(false);
    expect(badRegex.output).toContain('Invalid regular expression');

    const replaceRes = await executeLocalToolPipeline({
      toolName: 'replace_in_file',
      rawArgs: { path: sampleRel, find: 'UPDATED', replace: 'FINAL', all: true },
      permittedToolNames: ['replace_in_file'],
      ctx: baseCtx,
    });
    expect(replaceRes.ok).toBe(true);
    expect(JSON.parse(replaceRes.output).replacements).toBe(1);

    const bashEscape = await executeLocalToolPipeline({
      toolName: 'bash',
      rawArgs: { command: 'pwd', cwd: '../../etc' },
      permittedToolNames: ['bash'],
      ctx: baseCtx,
    });
    expect(bashEscape.ok).toBe(false);
    expect(bashEscape.output).toContain('Access denied');
  });

  it('validates fetch_url SSRF + redirect guards and search_web parsing', async () => {
    for (const blocked of [
      'http://127.0.0.1:3000/api/health',
      'http://[::1]:3000/api/health',
      'http://169.254.169.254/latest/meta-data/',
      'file:///etc/passwd',
    ]) {
      const res = await executeLocalToolPipeline({
        toolName: 'fetch_url',
        rawArgs: { url: blocked },
        permittedToolNames: ['fetch_url'],
        ctx: baseCtx,
      });
      expect(res.ok).toBe(false);
    }

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } })) as typeof fetch;
      const redirBlocked = await executeLocalToolPipeline({
        toolName: 'fetch_url',
        rawArgs: { url: 'https://example.com/start' },
        permittedToolNames: ['fetch_url'],
        ctx: baseCtx,
      });
      expect(redirBlocked.ok).toBe(false);
      expect(redirBlocked.output).toContain('Blocked internal/loopback');

      globalThis.fetch = (async () =>
        new Response('<html><body><h1>Doc Title</h1><p>Body text</p></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })) as typeof fetch;
      const htmlRes = await executeLocalToolPipeline({
        toolName: 'fetch_url',
        rawArgs: { url: 'https://example.com/doc', format: 'markdown' },
        permittedToolNames: ['fetch_url'],
        ctx: baseCtx,
      });
      expect(htmlRes.ok).toBe(true);
      expect(JSON.parse(htmlRes.output).content).toContain('# Doc Title');

      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            Heading: 'Vitest',
            AbstractText: 'Fast test runner.',
            AbstractURL: 'https://vitest.dev/',
            RelatedTopics: [
              { Name: 'Nested', Topics: [{ Text: 'Vitest Config', FirstURL: 'https://vitest.dev/config/' }] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )) as typeof fetch;
      const searchRes = await executeLocalToolPipeline({
        toolName: 'search_web',
        rawArgs: { query: 'vitest', max_results: 5 },
        permittedToolNames: ['search_web'],
        ctx: baseCtx,
      });
      expect(searchRes.ok).toBe(true);
      expect(JSON.parse(searchRes.output).results).toHaveLength(2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('runs add_memory, search_memories, update_memory, delete_memory with soft-delete and agent isolation', async () => {
    const memCtx: ToolContext = { ...baseCtx, agentName: 'memories_agent' };
    const addRes = await executeLocalToolPipeline({
      toolName: 'add_memory',
      rawArgs: {
        category: 'prefs',
        tags: ['theme', 'vitest'],
        memo: 'Prefer dark theme.',
        target_agent_id: baseCtx.agentId,
      },
      permittedToolNames: ['add_memory', 'search_memories', 'update_memory', 'delete_memory'],
      ctx: memCtx,
    });
    expect(addRes.ok).toBe(true);
    const createdId = JSON.parse(addRes.output).id as number;

    const exact = await executeLocalToolPipeline({
      toolName: 'search_memories',
      rawArgs: { tag: 'theme', target_agent_id: baseCtx.agentId },
      permittedToolNames: ['search_memories'],
      ctx: memCtx,
    });
    expect(JSON.parse(exact.output).count).toBeGreaterThanOrEqual(1);

    const partial = await executeLocalToolPipeline({
      toolName: 'search_memories',
      rawArgs: { tag: 'the', target_agent_id: baseCtx.agentId },
      permittedToolNames: ['search_memories'],
      ctx: memCtx,
    });
    expect(JSON.parse(partial.output).count).toBe(0);

    // Non-memories_agent cannot target a foreign agent ID
    const foreignAttempt = await executeLocalToolPipeline({
      toolName: 'add_memory',
      rawArgs: { memo: 'Self scoped', target_agent_id: 999999 },
      permittedToolNames: ['add_memory'],
      ctx: baseCtx,
    });
    const foreignParsed = JSON.parse(foreignAttempt.output);
    expect(foreignParsed.agent).toBe(baseCtx.agentId);

    const upd = await executeLocalToolPipeline({
      toolName: 'update_memory',
      rawArgs: { id: createdId, memo: 'Prefer high-contrast dark theme.', target_agent_id: baseCtx.agentId },
      permittedToolNames: ['update_memory'],
      ctx: memCtx,
    });
    expect(upd.ok).toBe(true);

    const del = await executeLocalToolPipeline({
      toolName: 'delete_memory',
      rawArgs: { id: createdId, target_agent_id: baseCtx.agentId },
      permittedToolNames: ['delete_memory'],
      ctx: memCtx,
    });
    expect(del.ok).toBe(true);
    expect(JSON.parse(del.output).soft_deleted).toBe(true);

    const row = await db('memories').where({ id: createdId }).first();
    expect(row.deleted_at).not.toBeNull();

    await db('memories').whereIn('id', [createdId, foreignParsed.id]).del();
  });

  it('validates ask, delegate, send_message, create_subagent, and remind_me contracts', async () => {
    const askRes = await executeLocalToolPipeline({
      toolName: 'ask',
      rawArgs: { agent: 'Writer', question: 'Status?' },
      permittedToolNames: ['ask'],
      ctx: { ...baseCtx, invokeContact: async ({ mode, targetAgentName }) => `${mode}:${targetAgentName}` },
    });
    expect(JSON.parse(askRes.output).answer).toBe('ask:Writer');

    const delRes = await executeLocalToolPipeline({
      toolName: 'delegate',
      rawArgs: { agent: 'Writer', task: 'Draft', context: 'Extra' },
      permittedToolNames: ['delegate'],
      ctx: { ...baseCtx, invokeContact: async ({ prompt }) => prompt },
    });
    expect(JSON.parse(delRes.output).response).toContain('Extra');

    const msgRes = await executeLocalToolPipeline({
      toolName: 'send_message',
      rawArgs: { target: 'all', visibility: 'private', content: 'Hello team' },
      permittedToolNames: ['send_message'],
      ctx: { ...baseCtx, teamType: 'Autonomous', sendTeamMessage: async ({ visibility }) => visibility },
    });
    expect(JSON.parse(msgRes.output).visibility).toBe('public_broadcast');

    const subRes = await executeLocalToolPipeline({
      toolName: 'create_subagent',
      rawArgs: { name: 'Helper', description: 'Short task', directions: 'Help' },
      permittedToolNames: ['create_subagent'],
      ctx: { ...baseCtx, createSubagent: async (inp) => ({ id: 42, name: inp.name }) },
    });
    expect(JSON.parse(subRes.output).id).toBe(42);

    const remRes = await executeLocalToolPipeline({
      toolName: 'remind_me',
      rawArgs: { request: 'Save test note' },
      permittedToolNames: ['remind_me'],
      ctx: { ...baseCtx, invokeMemoriesAgent: async (r) => `stored:${r}` },
    });
    expect(JSON.parse(remRes.output).memories_agent_response).toBe('stored:Save test note');
  });
});
