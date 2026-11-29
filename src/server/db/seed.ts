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

  // 5. Seed Starter Skill, Example Agents, Example Teams (Sequential, Hierarchical, Autonomous), and Sessions
  if (defaultNormalLlm) {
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

    const ensureExampleAgent = async (spec: {
      name: string;
      description: string;
      directions: string;
      temperature: number;
      note?: string;
      toolNames: string[];
      skillIds?: number[];
    }) => {
      const existing = await db('agents').where({ name: spec.name }).first();
      if (existing) return existing;

      const [aid] = await db('agents').insert({
        name: spec.name,
        description: spec.description,
        llm: defaultNormalLlm.id,
        directions: spec.directions,
        output_type: 'text',
        temperature: spec.temperature,
        is_system: false,
        note: spec.note ?? null,
      });

      if (spec.toolNames.length > 0) {
        const matchedTools = await db('tools').whereIn('name', spec.toolNames).select('id');
        for (const tool of matchedTools) {
          await db('agents_tools')
            .insert({ agent: aid, tool: tool.id })
            .onConflict(['agent', 'tool'])
            .ignore();
        }
      }

      if (spec.skillIds?.length) {
        for (const skillId of spec.skillIds) {
          await db('agents_skills')
            .insert({ agent: aid, skill: skillId })
            .onConflict(['agent', 'skill'])
            .ignore();
        }
      }

      return db('agents').where({ id: aid }).first();
    };

    // --- Sequential Example Agents ---
    const analyst = await ensureExampleAgent({
      name: 'Research Analyst',
      description: 'Gathers context, checks workspace files or web sources, and synthesizes structured findings.',
      directions:
        'You are Research Analyst. Investigate the user request thoroughly, use tools when factual inspection helps, and produce concise, well-cited findings for your team.',
      temperature: 0.4,
      note: 'Starter agent for Sequential pipeline.',
      toolNames: ['list', 'read_file', 'search_web', 'remind_me'],
      skillIds: starterSkill ? [starterSkill.id] : [],
    });

    const writer = await ensureExampleAgent({
      name: 'Technical Writer',
      description: 'Transforms analysis into polished, clear, actionable final deliverables.',
      directions:
        'You are Technical Writer. Review the incoming findings and craft a crisp, structured, user-ready response.',
      temperature: 0.5,
      note: 'Starter agent for Sequential pipeline.',
      toolNames: [],
    });

    // --- Hierarchical Example Agents ---
    const engineeringLead = await ensureExampleAgent({
      name: 'Engineering Lead',
      description: 'Coordinates isolated engineering specialists, delegates implementation and verification subtasks, and synthesizes final outcomes.',
      directions:
        'You are Engineering Lead. Break complex requests into clear subtasks, delegate or ask your isolated specialists (Backend Architect and QA Reviewer) when needed, and synthesize one cohesive answer for the user.',
      temperature: 0.4,
      note: 'Starter leader agent for Hierarchical team.',
      toolNames: ['ask', 'delegate', 'list', 'read_file', 'create_subagent', 'remind_me'],
      skillIds: starterSkill ? [starterSkill.id] : [],
    });

    const backendArchitect = await ensureExampleAgent({
      name: 'Backend Architect',
      description: 'Designs backend modules, inspects workspace source files, and proposes or edits code safely.',
      directions:
        'You are Backend Architect. Inspect relevant server files, design reliable data flows and APIs, and report clear technical specifications or changes back to your team leader.',
      temperature: 0.3,
      note: 'Starter worker agent for Hierarchical team.',
      toolNames: ['list', 'read_file', 'find_in_file', 'update_file', 'replace_in_file'],
    });

    const qaReviewer = await ensureExampleAgent({
      name: 'QA Reviewer',
      description: 'Audits edge cases, validates test coverage, and runs workspace checks (with approval for shell commands).',
      directions:
        'You are QA Reviewer. Identify edge cases, security risks, and missing tests in proposed work, and return concise verification findings to your team leader.',
      temperature: 0.2,
      note: 'Starter worker agent for Hierarchical team.',
      toolNames: ['list', 'read_file', 'find_in_file', 'bash'],
    });

    // --- Autonomous Example Agents ---
    const productStrategist = await ensureExampleAgent({
      name: 'Product Strategist',
      description: 'Evaluates user value, scope trade-offs, and external research while collaborating with peers.',
      directions:
        'You are Product Strategist in an Autonomous peer team. Exchange focused messages with teammates using send_message, ask, or delegate, keep scope practical, and conclude with [FINAL_ANSWER] when consensus is reached.',
      temperature: 0.6,
      note: 'Starter peer agent for Autonomous team.',
      toolNames: ['send_message', 'ask', 'delegate', 'search_web', 'fetch_url', 'remind_me'],
      skillIds: starterSkill ? [starterSkill.id] : [],
    });

    const systemsDesigner = await ensureExampleAgent({
      name: 'Systems Designer',
      description: 'Shapes architecture, component boundaries, and workspace implementation feasibility in peer discussions.',
      directions:
        'You are Systems Designer in an Autonomous peer team. Inspect workspace context when helpful, collaborate via send_message/ask, and converge toward practical architectural decisions.',
      temperature: 0.5,
      note: 'Starter peer agent for Autonomous team.',
      toolNames: ['send_message', 'ask', 'delegate', 'list', 'read_file', 'find_in_file'],
    });

    const securityAuditor = await ensureExampleAgent({
      name: 'Security Auditor',
      description: 'Reviews proposals for input validation, secret safety, SSRF/path guards, and least-privilege access.',
      directions:
        'You are Security Auditor in an Autonomous peer team. Highlight concrete security risks and mitigations via send_message or ask so the final recommendation is safe by default.',
      temperature: 0.3,
      note: 'Starter peer agent for Autonomous team.',
      toolNames: ['send_message', 'ask', 'list', 'read_file', 'find_in_file'],
    });

    // Seed useful starter contacts for standalone prompt previews
    const starterContacts: Array<{ agent: number; contact: number; mode: 'ask' | 'delegate' }> = [
      { agent: engineeringLead.id, contact: backendArchitect.id, mode: 'delegate' },
      { agent: engineeringLead.id, contact: qaReviewer.id, mode: 'delegate' },
      { agent: productStrategist.id, contact: systemsDesigner.id, mode: 'ask' },
      { agent: productStrategist.id, contact: securityAuditor.id, mode: 'ask' },
    ];
    for (const c of starterContacts) {
      await db('agents_contacts')
        .insert({ agent: c.agent, contact: c.contact, ask_or_delegate: c.mode })
        .onConflict(['agent', 'contact', 'ask_or_delegate'])
        .ignore();
    }

    // --- Seed 3 Example Teams (Sequential, Hierarchical, Autonomous) ---
    const ensureExampleTeam = async (spec: {
      name: string;
      description: string;
      type: 'Sequential' | 'Hierarchical' | 'Autonomous';
      leader_agent: number | null;
      max_turns: number;
      max_handoffs: number;
      workerIds: number[];
      starterSessionTitle: string;
    }) => {
      const existingTeam = await db('teams').where({ name: spec.name }).first();
      if (existingTeam) return existingTeam;

      const [teamId] = await db('teams').insert({
        name: spec.name,
        description: spec.description,
        type: spec.type,
        leader_agent: spec.leader_agent,
        max_turns: spec.max_turns,
        max_handoffs: spec.max_handoffs,
      });

      for (let i = 0; i < spec.workerIds.length; i++) {
        await db('teams_agents')
          .insert({ team: teamId, agent: spec.workerIds[i], order_index: i })
          .onConflict(['team', 'agent'])
          .ignore();
      }

      await db('sessions').insert({
        title: spec.starterSessionTitle,
        team: teamId,
        status: 'idle',
        compaction_threshold_pct: 80,
      });

      return db('teams').where({ id: teamId }).first();
    };

    await ensureExampleTeam({
      name: 'Research & Synthesis Pipeline',
      description: 'Sequential two-agent crew: Research Analyst investigates first, then Technical Writer polishes the final answer.',
      type: 'Sequential',
      leader_agent: null,
      max_turns: 16,
      max_handoffs: 6,
      workerIds: [analyst.id, writer.id],
      starterSessionTitle: 'Welcome Exploration Session',
    });

    await ensureExampleTeam({
      name: 'Engineering Delivery Squad',
      description: 'Hierarchical team led by Engineering Lead coordinating isolated Backend Architect and QA Reviewer workers.',
      type: 'Hierarchical',
      leader_agent: engineeringLead.id,
      max_turns: 20,
      max_handoffs: 12,
      workerIds: [backendArchitect.id, qaReviewer.id],
      starterSessionTitle: 'Hierarchical Delivery Session',
    });

    await ensureExampleTeam({
      name: 'Autonomous Architecture Council',
      description: 'Autonomous peer team where Product Strategist, Systems Designer, and Security Auditor collaborate directly.',
      type: 'Autonomous',
      leader_agent: null,
      max_turns: 16,
      max_handoffs: 10,
      workerIds: [productStrategist.id, systemsDesigner.id, securityAuditor.id],
      starterSessionTitle: 'Autonomous Council Session',
    });
  }
}
