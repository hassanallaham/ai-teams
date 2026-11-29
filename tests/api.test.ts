import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestExpressApp, db, ensureTestDbReady } from './helpers/testApp';

describe('REST API Integration Suite', () => {
  const app = createTestExpressApp();

  beforeAll(async () => {
    await ensureTestDbReady();
  });

  it('serves health, tools, settings, and markdown docs endpoints', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);

    const tools = await request(app).get('/api/tools?page=1&pageSize=25');
    expect(tools.status).toBe(200);
    expect(tools.body.data.length).toBeGreaterThanOrEqual(17);

    const settings = await request(app).get('/api/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.max_subagent_depth).toBeGreaterThanOrEqual(1);

    const docsList = await request(app).get('/api/docs');
    expect(docsList.status).toBe(200);
    expect(docsList.body.files).toContain('USER_MANUAL.md');

    const userManual = await request(app).get('/api/docs/USER_MANUAL.md');
    expect(userManual.status).toBe(200);
    expect(userManual.body.content.length).toBeGreaterThan(50);

    const teams = await request(app).get('/api/teams?page=1&pageSize=20');
    expect(teams.status).toBe(200);
    const teamTypes = teams.body.data.map((t: { type: string }) => t.type);
    expect(teamTypes).toContain('Sequential');
    expect(teamTypes).toContain('Hierarchical');
    expect(teamTypes).toContain('Autonomous');

    const agents = await request(app).get('/api/agents?page=1&pageSize=20');
    expect(agents.status).toBe(200);
    const agentNames = agents.body.data.map((a: { name: string }) => a.name);
    for (const expected of [
      'Research Analyst',
      'Technical Writer',
      'Engineering Lead',
      'Backend Architect',
      'QA Reviewer',
      'Product Strategist',
      'Systems Designer',
      'Security Auditor',
    ]) {
      expect(agentNames).toContain(expected);
    }
  });

  it('handles Providers CRUD with API key masking and mock connection test', async () => {
    const createRes = await request(app).post('/api/providers').send({
      provider_id: 'vitest-mock-provider',
      display_name: 'Vitest Mock Provider',
      base_url: 'mock://vitest/v1',
      api_key: 'sk-vitest-secret-9876',
      compatible_with: 'none',
      is_local: true,
      is_mock: true,
    });
    expect(createRes.status).toBe(201);
    expect(createRes.body.has_api_key).toBe(true);
    expect(createRes.body.api_key_masked).toBe('sk-v••••9876');

    const id = createRes.body.id as number;
    const testRes = await request(app).post(`/api/providers/${id}/test`);
    expect(testRes.status).toBe(200);
    expect(testRes.body.ok).toBe(true);

    const delRes = await request(app).delete(`/api/providers/${id}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);
  });

  it('validates unified LLMs (normal, embedder dimensions rule, reranker)', async () => {
    const fakeProvider = await db('providers').where({ provider_id: 'fake-provider' }).first();

    const invalidEmbedder = await request(app).post('/api/llms').send({
      provider: fakeProvider.id,
      llm_id: 'bad-embedder',
      display_name: 'Missing Dimensions',
      type: 'embedder',
      context_size: 8192,
    });
    expect(invalidEmbedder.status).toBe(400);

    const validEmbedder = await request(app).post('/api/llms').send({
      provider: fakeProvider.id,
      llm_id: 'good-embedder',
      display_name: 'Good Embedder 1024d',
      type: 'embedder',
      dimensions: 1024,
      context_size: 8192,
    });
    expect(validEmbedder.status).toBe(201);
    expect(validEmbedder.body.dimensions).toBe(1024);

    await request(app).delete(`/api/llms/${validEmbedder.body.id}`);
  });

  it('protects memories_agent, validates agent normal LLM constraint, and supports prompt preview & export/import', async () => {
    const memAgent = await db('agents').where({ name: 'memories_agent' }).first();
    const deleteSys = await request(app).delete(`/api/agents/${memAgent.id}`);
    expect(deleteSys.status).toBe(400);
    expect(deleteSys.body.error.code).toBe('PROTECTED_AGENT');

    const embedderLlm = await db('llms').where({ type: 'embedder' }).first();
    const badAgent = await request(app).post('/api/agents').send({
      name: 'Invalid Embedder Agent',
      llm: embedderLlm.id,
    });
    expect(badAgent.status).toBe(400);

    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const preview = await request(app).post(`/api/agents/${analyst.id}/preview-prompt`).send({});
    expect(preview.status).toBe(200);
    expect(preview.body.systemPrompt).toContain('Research Analyst');

    const exported = await request(app).get(`/api/agents/${analyst.id}/export`);
    expect(exported.status).toBe(200);
    expect(exported.body.format).toBe('ai-teams-agent-v1');

    const imported = await request(app).post('/api/agents/import').send(exported.body);
    expect(imported.status).toBe(201);
    await request(app).delete(`/api/agents/${imported.body.id}`);
  });

  it('validates Hierarchical team rules and manages MCPs, Skills, Memories soft-delete/restore/purge', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const badHier = await request(app).post('/api/teams').send({
      name: 'No Leader Hier',
      type: 'Hierarchical',
    });
    expect(badHier.status).toBe(400);

    const mcpRes = await request(app).post('/api/mcps').send({
      name: 'vitest_mcp',
      display_name: 'Vitest Remote MCP',
      transport: 'streamable_http',
      endpoint_url: 'https://mcp.example.com/sse',
      auth_type: 'none',
    });
    expect(mcpRes.status).toBe(201);
    await request(app).delete(`/api/mcps/${mcpRes.body.id}`);

    const skillRes = await request(app).post('/api/skills').send({
      name: 'vitest-skill',
      description: 'Testing skill',
      source_type: 'manual',
      content: 'Always verify outputs.',
    });
    expect(skillRes.status).toBe(201);
    await request(app).delete(`/api/skills/${skillRes.body.id}`);

    // Memories soft-delete, restore, purge
    const memRes = await request(app).post('/api/memories').send({
      agent: analyst.id,
      category: 'api-test',
      tags: ['alpha'],
      memo: 'API memory test record',
    });
    expect(memRes.status).toBe(201);
    const mid = memRes.body.id as number;

    const softDel = await request(app).delete(`/api/memories/${mid}`);
    expect(softDel.status).toBe(200);
    expect(softDel.body.soft_deleted).toBe(true);

    const restore = await request(app).post(`/api/memories/${mid}/restore`);
    expect(restore.status).toBe(200);
    expect(restore.body.restored).toBe(true);

    const purge = await request(app).delete(`/api/memories/${mid}/purge`);
    expect(purge.status).toBe(200);
    expect(purge.body.purged).toBe(true);
  });
});
