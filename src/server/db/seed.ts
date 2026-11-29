import { db } from './connection';

/**
 * Seeds initial providers, unified LLMs (normal, embedder, reranker),
 * default settings, the protected memories_agent system agent, and a starter team.
 * Must run AFTER tool directory synchronization so memory tools already exist in DB.
 */
export async function seedDatabase(): Promise<void> {
  // 1. Seed Built-in Fake/Mock Provider + Google Gemini Provider
  let fakeProvider = await db('providers').where({ provider_id: 'fake-provider' }).first();
  if (!fakeProvider) {
    const [id] = await db('providers').insert({
      provider_id: 'fake-provider',
      display_name: 'Fake Mock Provider (Offline Testing)',
      base_url: 'mock://localhost/v1',
      api_key: null,
      compatible_with: 'none',
      is_local: true,
      is_mock: true,
      description: 'Deterministic built-in mock LLM provider for offline workflow, tool-calling, and UI testing.',
    });
    fakeProvider = await db('providers').where({ id }).first();
  }

  let googleProvider = await db('providers').where({ provider_id: 'google-gemini' }).first();
  if (!googleProvider) {
    const [id] = await db('providers').insert({
      provider_id: 'google-gemini',
      display_name: 'Google Gemini (Server Env Key)',
      base_url: 'https://generativelanguage.googleapis.com',
      api_key: null, // Automatically falls back to process.env.GEMINI_API_KEY on server
      compatible_with: 'google',
      is_local: false,
      is_mock: false,
      description: 'Uses @google/genai server SDK with GEMINI_API_KEY environment secret when provider api_key is empty.',
    });
    googleProvider = await db('providers').where({ id }).first();
  }

  // 2. Seed Unified LLMs (normal, embedder, reranker)
  const existingLlms = await db('llms').count<{ count: number }>('id as count').first();
  if (!existingLlms || Number(existingLlms.count) === 0) {
    await db('llms').insert([
      {
        provider: fakeProvider.id,
        llm_id: 'fake-reasoner-pro',
        display_name: 'Fake Reasoner Pro (Mock Chat)',
        type: 'normal',
        dimensions: null,
        context_size: 64000,
        is_reasoner: 1,
        has_vision_capability: 0,
        trained_tool_calling: 1,
        input_cost_per_1m: 0,
        output_cost_per_1m: 0,
        description: 'Simulated reasoning & tool-calling chat model for offline testing.',
      },
      {
        provider: fakeProvider.id,
        llm_id: 'fake-embedder-v1',
        display_name: 'Fake Embedder 768d (Mock)',
        type: 'embedder',
        dimensions: 768,
        context_size: 8192,
        is_reasoner: 0,
        has_vision_capability: 0,
        trained_tool_calling: 0,
        input_cost_per_1m: 0,
        output_cost_per_1m: 0,
        description: 'Mock 768-dimension embedding model ready for V2 Knowledge Base testing.',
      },
      {
        provider: fakeProvider.id,
        llm_id: 'fake-reranker-v1',
        display_name: 'Fake Reranker v1 (Mock)',
        type: 'reranker',
        dimensions: null,
        context_size: 8192,
        is_reasoner: 0,
        has_vision_capability: 0,
        trained_tool_calling: 0,
        input_cost_per_1m: 0,
        output_cost_per_1m: 0,
        description: 'Mock cross-encoder reranking model ready for V2 Hybrid RAG.',
      },
      {
        provider: googleProvider.id,
        llm_id: 'gemini-4-hydrogen',
        display_name: 'Gemini 4 Hydrogen',
        type: 'normal',
        dimensions: null,
        context_size: 1000000,
        is_reasoner: 1,
        has_vision_capability: 1,
        trained_tool_calling: 1,
        input_cost_per_1m: 0.15,
        output_cost_per_1m: 0.6,
        description: 'Fast, capable Google Gemini reasoning and tool-calling model.',
      },
      {
        provider: googleProvider.id,
        llm_id: 'gemini-embedding-2',
        display_name: 'Gemini Embedding 2 (1536d)',
        type: 'embedder',
        dimensions: 1536,
        context_size: 8192,
        is_reasoner: 0,
        has_vision_capability: 0,
        trained_tool_calling: 0,
        input_cost_per_1m: 0.02,
        output_cost_per_1m: 0,
        description: 'Google Gemini text embedding model (1536 dimensions).',
      },
    ]);
  }

  const defaultNormalLlm =
    (await db('llms').where({ llm_id: 'fake-reasoner-pro', type: 'normal' }).first()) ||
    (await db('llms').where({ type: 'normal' }).first());

  // 3. Seed Settings
  const defaultSettings: Record<string, unknown> = {
    workspace_root_path: process.cwd(),
    search_provider: 'duckduckgo',
    search_api_key: null,
    searxng_url: 'http://localhost:8080',
    memories_agent_llm_id: defaultNormalLlm ? defaultNormalLlm.id : null,
    default_compaction_threshold_pct: 80,
    max_subagent_depth: 2,
    default_page_size: 10,
  };

  for (const [key, val] of Object.entries(defaultSettings)) {
    const exists = await db('settings').where({ key }).first();
    if (!exists) {
      await db('settings').insert({
        key,
        value_json: JSON.stringify(val),
      });
    }
  }

  // 4. Seed Protected System Agent: memories_agent
  let memoriesAgent = await db('agents').where({ name: 'memories_agent' }).first();
  if (!memoriesAgent && defaultNormalLlm) {
    const [id] = await db('agents').insert({
      name: 'memories_agent',
      description: 'Dedicated system agent responsible exclusively for storing, searching, updating, and soft-deleting agent memories.',
      llm: defaultNormalLlm.id,
      directions:
        'You are memories_agent. Your sole responsibility is managing persistent memories for the requesting agent using add_memory, search_memories, update_memory, and delete_memory. Always verify existing memories before adding duplicates and return concise, accurate summaries.',
      output_type: 'text',
      temperature: 0.2,
      is_system: true,
      note: 'Protected system agent used by the remind_me tool.',
    });
    memoriesAgent = await db('agents').where({ id }).first();

    // Grant ONLY memory CRUD tools to memories_agent
    const memoryTools = await db('tools')
      .whereIn('name', ['add_memory', 'search_memories', 'update_memory', 'delete_memory'])
      .select('id');
    for (const tool of memoryTools) {
      await db('agents_tools')
        .insert({ agent: memoriesAgent.id, tool: tool.id })
        .onConflict(['agent', 'tool'])
        .ignore();
    }
  }

  // 5. Seed Starter Skill, Agents, and Team (if no user teams exist yet)
  const existingTeams = await db('teams').count<{ count: number }>('id as count').first();
  if ((!existingTeams || Number(existingTeams.count) === 0) && defaultNormalLlm) {
    // Starter Skill
    let starterSkill = await db('skills').where({ name: 'structured-analysis' }).first();
    if (!starterSkill) {
      const [sid] = await db('skills').insert({
        name: 'structured-analysis',
        description: 'Guides agents to organize findings into clear evidence, risks, and actionable recommendations.',
        source_type: 'manual',
        source_url: null,
        content:
          'When analyzing any topic:\n1. Separate verified facts from assumptions.\n2. Surface edge cases or risks explicitly.\n3. End with concrete next steps.',
        version: '1.0.0',
        is_enabled: true,
      });
      starterSkill = await db('skills').where({ id: sid }).first();
    }

    // Starter Agents
    let analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    if (!analyst) {
      const [aid] = await db('agents').insert({
        name: 'Research Analyst',
        description: 'Gathers context, checks workspace files or web sources, and synthesizes structured findings.',
        llm: defaultNormalLlm.id,
        directions:
          'You are Research Analyst. Investigate the user request thoroughly, use tools when factual inspection helps, and produce concise, well-cited findings for your team.',
        output_type: 'text',
        temperature: 0.4,
        is_system: false,
      });
      analyst = await db('agents').where({ id: aid }).first();

      const analystTools = await db('tools')
        .whereIn('name', ['list', 'read_file', 'search_web', 'remind_me'])
        .select('id');
      for (const tool of analystTools) {
        await db('agents_tools')
          .insert({ agent: analyst.id, tool: tool.id })
          .onConflict(['agent', 'tool'])
          .ignore();
      }
      if (starterSkill) {
        await db('agents_skills')
          .insert({ agent: analyst.id, skill: starterSkill.id })
          .onConflict(['agent', 'skill'])
          .ignore();
      }
    }

    let writer = await db('agents').where({ name: 'Technical Writer' }).first();
    if (!writer) {
      const [wid] = await db('agents').insert({
        name: 'Technical Writer',
        description: 'Transforms analysis into polished, clear, actionable final deliverables.',
        llm: defaultNormalLlm.id,
        directions:
          'You are Technical Writer. Review the incoming findings and craft a crisp, structured, user-ready response.',
        output_type: 'text',
        temperature: 0.5,
        is_system: false,
      });
      writer = await db('agents').where({ id: wid }).first();
    }

    // Starter Sequential Team
    const [teamId] = await db('teams').insert({
      name: 'Research & Synthesis Pipeline',
      description: 'Sequential two-agent crew: Research Analyst investigates first, then Technical Writer polishes the final answer.',
      type: 'Sequential',
      leader_agent: null,
      max_turns: 16,
      max_handoffs: 6,
    });

    await db('teams_agents').insert([
      { team: teamId, agent: analyst.id, order_index: 0 },
      { team: teamId, agent: writer.id, order_index: 1 },
    ]);

    // Starter Session
    await db('sessions').insert({
      title: 'Welcome Exploration Session',
      team: teamId,
      status: 'idle',
      compaction_threshold_pct: 80,
    });
  }
}
