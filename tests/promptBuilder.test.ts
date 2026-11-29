import { beforeAll, describe, expect, it } from 'vitest';
import { buildAgentSystemPrompt } from '../src/server/services/promptBuilder';
import { db, ensureTestDbReady } from './helpers/testApp';

describe('Prompt Builder & System Context Assembly', () => {
  beforeAll(async () => {
    await ensureTestDbReady();
  });

  it('compiles triple-stash templates without HTML escaping JSON/code and injects skills & tools', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    expect(analyst).toBeTruthy();

    const assembled = await buildAgentSystemPrompt({
      agentId: analyst.id,
      compactedHistory: 'Summary {"key":"value"} & <tag>',
    });

    expect(assembled.systemPrompt).toContain('Research Analyst');
    expect(assembled.systemPrompt).toContain('Summary {"key":"value"} & <tag>');
    expect(assembled.systemPrompt).not.toContain('&quot;');
    expect(assembled.tools.length).toBeGreaterThanOrEqual(4);
    expect(assembled.skills.some((s) => s.name === 'structured-analysis')).toBe(true);
    expect(assembled.estimatedTokens).toBeGreaterThan(20);
  });

  it('respects excludeCoworkers isolation and additionalWorkers merging', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const writer = await db('agents').where({ name: 'Technical Writer' }).first();
    const askTool = await db('tools').where({ name: 'ask' }).first();

    // Temporarily assign ask tool and contact to analyst
    await db('agents_tools').insert({ agent: analyst.id, tool: askTool.id }).onConflict(['agent', 'tool']).ignore();
    await db('agents_contacts')
      .insert({ agent: analyst.id, contact: writer.id, ask_or_delegate: 'ask' })
      .onConflict(['agent', 'contact', 'ask_or_delegate'])
      .ignore();

    try {
      const normalPrompt = await buildAgentSystemPrompt({ agentId: analyst.id });
      expect(normalPrompt.askCoworkers.some((c) => c.id === writer.id)).toBe(true);
      expect(normalPrompt.systemPrompt).toContain('Coworkers You Can Ask');

      const isolatedPrompt = await buildAgentSystemPrompt({
        agentId: analyst.id,
        teamContext: {
          id: 1,
          name: 'Isolated Team',
          type: 'Hierarchical',
          role_instructions: 'Report only to leader.',
          excludeCoworkers: true,
        },
      });
      expect(isolatedPrompt.askCoworkers).toHaveLength(0);
      expect(isolatedPrompt.delegateCoworkers).toHaveLength(0);
      expect(isolatedPrompt.systemPrompt).not.toContain('Coworkers You Can Ask');
    } finally {
      await db('agents_contacts').where({ agent: analyst.id, contact: writer.id }).del();
      await db('agents_tools').where({ agent: analyst.id, tool: askTool.id }).del();
    }
  });
});
