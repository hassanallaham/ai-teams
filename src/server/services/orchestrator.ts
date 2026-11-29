import { Response } from 'express';
import { db } from '../db/connection';
import { SessionTelemetry } from '../../shared/types';
import { buildAgentSystemPrompt, estimateTextTokens } from './promptBuilder';
import { ChatTurnMessage, invokeLlmCompletion, LlmConfig, ProviderConfig } from './llmAdapter';
import { executeLocalToolPipeline } from './toolRegistry';
import { invokeRemoteMcpTool } from './mcpClient';
import { getRawSettings } from './settingsService';
import { ToolContext } from '../tools/toolContract';

interface PendingApproval {
  resolve: (decision: { approved: boolean; feedback?: string }) => void;
}

const sseClients = new Map<number, Set<Response>>();
const activeRuns = new Map<number, AbortController>();
const pendingApprovals = new Map<string, PendingApproval>();

/**
 * Registers an Express SSE response stream for a given session ID.
 */
export function subscribeSessionStream(sessionId: number, res: Response): () => void {
  let set = sseClients.get(sessionId);
  if (!set) {
    set = new Set();
    sseClients.set(sessionId, set);
  }
  set.add(res);
  return () => {
    set?.delete(res);
    if (set && set.size === 0) {
      sseClients.delete(sessionId);
    }
  };
}

/**
 * Emits a typed JSON event to all SSE listeners subscribed to a session.
 */
export function emitSessionEvent(sessionId: number, event: string, data: Record<string, unknown>): void {
  const clients = sseClients.get(sessionId);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    res.write(payload);
  }
}

/**
 * Resolves a paused tool execution approval prompt from the user.
 */
export function resolveToolApproval(
  sessionId: number,
  messageId: number,
  approved: boolean,
  feedback?: string
): boolean {
  const key = `${sessionId}:${messageId}`;
  const entry = pendingApprovals.get(key);
  if (!entry) return false;
  pendingApprovals.delete(key);
  entry.resolve({ approved, feedback });
  return true;
}

/**
 * Aborts an active streaming orchestration run for a session.
 */
export function abortSessionRun(sessionId: number): boolean {
  const controller = activeRuns.get(sessionId);
  if (!controller) return false;
  controller.abort();
  activeRuns.delete(sessionId);
  // Reject any pending approvals so promises settle cleanly
  for (const [key, entry] of pendingApprovals.entries()) {
    if (key.startsWith(`${sessionId}:`)) {
      pendingApprovals.delete(key);
      entry.resolve({ approved: false, feedback: 'Session run aborted by user.' });
    }
  }
  return true;
}

async function loadAgentWithModel(agentId: number) {
  const agent = await db('agents').where({ id: agentId }).first();
  if (!agent) throw new Error(`Agent ${agentId} not found`);
  const llm = (await db('llms').where({ id: agent.llm }).first()) as LlmConfig | undefined;
  if (!llm) throw new Error(`LLM ${agent.llm} for agent "${agent.name}" not found`);
  const provider = (await db('providers').where({ id: llm.provider }).first()) as ProviderConfig | undefined;
  if (!provider) throw new Error(`Provider for LLM "${llm.display_name}" not found`);
  return { agent, llm, provider };
}

/**
 * Computes comprehensive token, cost, and context-window usage telemetry for a session.
 */
export async function computeSessionTelemetry(sessionId: number): Promise<SessionTelemetry> {
  const session = await db('sessions').where({ id: sessionId }).first();
  if (!session) throw new Error(`Session ${sessionId} not found`);

  const latestCompaction = await db('compactions')
    .where({ session: sessionId })
    .orderBy('id', 'desc')
    .first();

  const compactionCountRow = await db('compactions')
    .where({ session: sessionId })
    .count<{ count: number }>('id as count')
    .first();

  const messages = await db('messages')
    .leftJoin('agents', 'messages.agent', 'agents.id')
    .where('messages.session', sessionId)
    .select('messages.*', 'agents.name as agent_name');

  let totalPrompt = 0;
  let totalCompletion = 0;
  let totalTokens = 0;
  let totalCost = 0;
  let uncompactedTokens = latestCompaction ? Number(latestCompaction.tokens_after || 0) : 0;

  const byAgentMap = new Map<
    string,
    {
      agent_id: number | null;
      agent_name: string;
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      cost_usd: number;
      message_count: number;
    }
  >();

  for (const m of messages) {
    totalPrompt += Number(m.prompt_tokens || 0);
    totalCompletion += Number(m.completion_tokens || 0);
    totalTokens += Number(m.token_count || 0);
    totalCost += Number(m.estimated_cost_usd || 0);

    if (!latestCompaction || m.id > latestCompaction.up_to_message_id) {
      uncompactedTokens += Number(m.token_count || estimateTextTokens(m.content || ''));
    }

    const key = String(m.agent ?? 'user');
    const existing = byAgentMap.get(key) || {
      agent_id: m.agent ?? null,
      agent_name: m.agent_name || (m.role === 'user' ? 'User' : 'System'),
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cost_usd: 0,
      message_count: 0,
    };
    existing.prompt_tokens += Number(m.prompt_tokens || 0);
    existing.completion_tokens += Number(m.completion_tokens || 0);
    existing.total_tokens += Number(m.token_count || 0);
    existing.cost_usd += Number(m.estimated_cost_usd || 0);
    existing.message_count += 1;
    byAgentMap.set(key, existing);
  }

  // Determine representative context limit from team leader or first worker
  const team = await db('teams').where({ id: session.team }).first();
  let contextLimit = 64000;
  if (team) {
    const firstAgentId =
      team.leader_agent ||
      (await db('teams_agents').where({ team: team.id }).orderBy('order_index', 'asc').first())?.agent;
    if (firstAgentId) {
      const agent = await db('agents').where({ id: firstAgentId }).first();
      const llm = agent ? await db('llms').where({ id: agent.llm }).first() : null;
      if (llm?.context_size) contextLimit = Number(llm.context_size);
    }
  }

  const contextUsagePct = contextLimit > 0 ? Math.min(100, Math.round((uncompactedTokens / contextLimit) * 100)) : 0;

  return {
    session_id: sessionId,
    total_prompt_tokens: totalPrompt,
    total_completion_tokens: totalCompletion,
    total_tokens: totalTokens,
    total_cost_usd: Number(totalCost.toFixed(6)),
    uncompacted_tokens: uncompactedTokens,
    context_limit_tokens: contextLimit,
    context_usage_pct: contextUsagePct,
    compaction_count: Number(compactionCountRow?.count || 0),
    by_agent: Array.from(byAgentMap.values()),
  };
}

/**
 * Compacts uncompacted messages in a session into a summary checkpoint in `compactions`.
 */
export async function compactSessionHistory(sessionId: number, agentId: number | null = null): Promise<{
  compacted: boolean;
  compaction_id?: number;
  tokens_before: number;
  tokens_after: number;
}> {
  const session = await db('sessions').where({ id: sessionId }).first();
  if (!session) throw new Error(`Session ${sessionId} not found`);

  const latestCompaction = await db('compactions')
    .where({ session: sessionId })
    .orderBy('id', 'desc')
    .first();

  let msgQuery = db('messages')
    .leftJoin('agents', 'messages.agent', 'agents.id')
    .where('messages.session', sessionId)
    .orderBy('messages.id', 'asc')
    .select('messages.*', 'agents.name as agent_name');

  if (latestCompaction) {
    msgQuery = msgQuery.andWhere('messages.id', '>', latestCompaction.up_to_message_id);
  }

  const uncompacted = await msgQuery;
  if (uncompacted.length < 2) {
    return { compacted: false, tokens_before: 0, tokens_after: 0 };
  }

  emitSessionEvent(sessionId, 'compaction_started', { message_count: uncompacted.length });

  const transcript = uncompacted
    .map((m) => `[${m.agent_name || m.role}]: ${m.content}`)
    .join('\n\n')
    .slice(0, 30000);

  const tokensBefore =
    (latestCompaction ? Number(latestCompaction.tokens_after || 0) : 0) + estimateTextTokens(transcript);

  // Pick a summarizer LLM from the team
  const team = await db('teams').where({ id: session.team }).first();
  const summarizerAgentId =
    agentId ||
    team?.leader_agent ||
    (await db('teams_agents').where({ team: session.team }).orderBy('order_index', 'asc').first())?.agent;

  let summaryText = '';
  if (summarizerAgentId) {
    try {
      const { llm, provider } = await loadAgentWithModel(summarizerAgentId);
      const res = await invokeLlmCompletion({
        provider,
        llm,
        agentName: 'Context Compactor',
        systemPrompt:
          'Summarize the conversation transcript concisely while preserving all key facts, decisions, file paths, tool outcomes, and open tasks.',
        messages: [
          {
            role: 'user',
            content: `${latestCompaction ? `Prior Summary:\n${latestCompaction.history}\n\n` : ''}New Messages:\n${transcript}`,
          },
        ],
        tools: [],
        temperature: 0.2,
        maxOutput: 1024,
        outputType: 'text',
      });
      summaryText = res.text;
    } catch {
      // Deterministic fallback summary if provider fails during compaction
      summaryText = `${latestCompaction ? latestCompaction.history + '\n\n' : ''}Summary of ${uncompacted.length} messages:\n${transcript.slice(0, 2000)}`;
    }
  } else {
    summaryText = transcript.slice(0, 2000);
  }

  const tokensAfter = estimateTextTokens(summaryText);
  const lastMsgId = uncompacted[uncompacted.length - 1].id;

  const [compactionId] = await db('compactions').insert({
    session: sessionId,
    agent: agentId,
    up_to_message_id: lastMsgId,
    history: summaryText,
    tokens_before: tokensBefore,
    tokens_after: tokensAfter,
  });

  emitSessionEvent(sessionId, 'compaction_completed', {
    compaction_id: compactionId,
    tokens_before: tokensBefore,
    tokens_after: tokensAfter,
  });

  return { compacted: true, compaction_id: compactionId, tokens_before: tokensBefore, tokens_after: tokensAfter };
}

/**
 * Executes one complete agent turn (including multi-round tool calls and human-in-the-loop approvals).
 */
async function executeAgentTurn(params: {
  sessionId: number;
  agentId: number;
  team: { id: number; name: string; type: 'Sequential' | 'Hierarchical' | 'Autonomous' };
  roleInstructions: string;
  incomingPrompt: string;
  visibility?: 'user_facing' | 'public_broadcast' | 'public_directed' | 'private';
  toAgentId?: number | null;
  overrideWorkers?: Array<{ id: number; name: string; description: string | null }>;
  additionalWorkers?: Array<{ id: number; name: string; description: string | null }>;
  excludeCoworkers?: boolean;
  subagentDepth?: number;
  signal: AbortSignal;
  invokeContact?: ToolContext['invokeContact'];
  sendTeamMessage?: ToolContext['sendTeamMessage'];
  createSubagent?: ToolContext['createSubagent'];
}): Promise<string> {
  const { sessionId, agentId, team, signal } = params;
  if (signal.aborted) throw new Error('Run aborted');

  const settings = await getRawSettings();
  const { agent, llm, provider } = await loadAgentWithModel(agentId);
  const session = await db('sessions').where({ id: sessionId }).first();

  // Check automatic compaction threshold before assembling context
  const telemetry = await computeSessionTelemetry(sessionId);
  const threshold = session?.compaction_threshold_pct ?? settings.default_compaction_threshold_pct ?? 80;
  if (telemetry.context_usage_pct >= threshold) {
    await compactSessionHistory(sessionId, agentId);
  }

  const latestCompaction = await db('compactions')
    .where({ session: sessionId })
    .orderBy('id', 'desc')
    .first();

  const assembled = await buildAgentSystemPrompt({
    agentId,
    teamContext: {
      id: team.id,
      name: team.name,
      type: team.type,
      role_instructions: params.roleInstructions,
      overrideWorkers: params.overrideWorkers,
      additionalWorkers: params.additionalWorkers,
      excludeCoworkers: params.excludeCoworkers,
    },
    compactedHistory: latestCompaction?.history || null,
  });

  // Load uncompacted messages visible to this agent
  let msgQuery = db('messages')
    .leftJoin('agents', 'messages.agent', 'agents.id')
    .where('messages.session', sessionId)
    .orderBy('messages.id', 'asc')
    .select('messages.*', 'agents.name as agent_name');

  if (latestCompaction) {
    msgQuery = msgQuery.andWhere('messages.id', '>', latestCompaction.up_to_message_id);
  }

  const rawHistory = await msgQuery;
  const visibleHistory: ChatTurnMessage[] = rawHistory
    .filter((m) => {
      if (m.role === 'user' || m.visibility === 'user_facing') return true;
      if (m.visibility === 'public_broadcast' || m.visibility === 'public_directed') return true;
      if (m.agent === agentId || m.to_agent === agentId) return true;
      return false;
    })
    .slice(-30)
    .map((m) => {
      // Historical tool results from prior user turns are folded into assistant context notes
      // so OpenAI chat completions never receives orphaned role:'tool' messages without tool_calls.
      if (m.role === 'tool') {
        return {
          role: 'assistant' as const,
          content: `[Prior Tool Output (${m.tool_call_id || 'tool'})]: ${String(m.content || '').slice(0, 1500)}`,
        };
      }
      return {
        role: m.role === 'assistant' && m.agent === agentId ? ('assistant' as const) : ('user' as const),
        content: m.agent_name && m.agent !== agentId ? `[${m.agent_name}]: ${m.content}` : m.content,
      };
    });

  visibleHistory.push({ role: 'user', content: params.incomingPrompt });

  emitSessionEvent(sessionId, 'agent_started', {
    agent_id: agent.id,
    agent_name: agent.name,
    llm_name: llm.display_name,
  });

  // Isolated memories_agent execution bridge for remind_me tool
  const invokeMemoriesAgent = async (request: string): Promise<string> => {
    const memAgent = await db('agents').where({ name: 'memories_agent' }).first();
    if (!memAgent) throw new Error('System memories_agent is missing.');
    const memModel = await loadAgentWithModel(memAgent.id);
    const memPrompt = await buildAgentSystemPrompt({ agentId: memAgent.id });
    const memTurn: ChatTurnMessage[] = [
      {
        role: 'user',
        content: `Calling Agent ID: ${agent.id} (Name: "${agent.name}"). Always pass target_agent_id=${agent.id} to memory tools.\n\nRequest: ${request}`,
      },
    ];

    for (let step = 0; step < 4; step++) {
      const res = await invokeLlmCompletion({
        provider: memModel.provider,
        llm: memModel.llm,
        agentName: 'memories_agent',
        systemPrompt: memPrompt.systemPrompt,
        messages: memTurn,
        tools: memPrompt.tools,
        temperature: 0.2,
        maxOutput: 1024,
        outputType: 'text',
        signal,
      });

      if (res.toolCalls.length === 0) {
        return res.text || 'Memory task completed.';
      }

      memTurn.push({ role: 'assistant', content: res.text, tool_calls: res.toolCalls });
      for (const tc of res.toolCalls) {
        const result = await executeLocalToolPipeline({
          toolName: tc.name,
          rawArgs: { ...tc.arguments, target_agent_id: agent.id },
          permittedToolNames: memPrompt.tools.map((t) => t.name),
          ctx: {
            sessionId,
            agentId: agent.id,
            agentName: 'memories_agent',
            teamId: team.id,
            teamType: team.type,
            workspaceRoot: settings.workspace_root_path,
            subagentDepth: (params.subagentDepth ?? 0) + 1,
          },
        });
        memTurn.push({ role: 'tool', name: tc.name, tool_call_id: tc.id, content: result.output });
      }
    }
    return 'memories_agent reached step limit.';
  };

  const toolCtx: ToolContext = {
    sessionId,
    agentId: agent.id,
    agentName: agent.name,
    teamId: team.id,
    teamType: team.type,
    workspaceRoot: settings.workspace_root_path,
    subagentDepth: params.subagentDepth ?? 0,
    invokeContact: params.invokeContact,
    sendTeamMessage: params.sendTeamMessage,
    createSubagent: params.createSubagent,
    invokeMemoriesAgent,
  };

  let finalText = '';
  const localToolNames = assembled.tools.filter((t) => t.source === 'local').map((t) => t.name);

  for (let round = 0; round < 8; round++) {
    if (signal.aborted) throw new Error('Run aborted');

    const result = await invokeLlmCompletion({
      provider,
      llm,
      agentName: agent.name,
      systemPrompt: assembled.systemPrompt,
      messages: visibleHistory,
      tools: assembled.tools,
      temperature: Number(agent.temperature ?? 0.6),
      maxOutput: agent.max_output ?? null,
      outputType: agent.output_type,
      signal,
      onToken: (delta) => {
        emitSessionEvent(sessionId, 'token_delta', {
          agent_id: agent.id,
          agent_name: agent.name,
          delta,
        });
      },
      onReasoning: (delta) => {
        emitSessionEvent(sessionId, 'reasoning_delta', {
          agent_id: agent.id,
          agent_name: agent.name,
          delta,
        });
      },
    });

    const costUsd =
      (result.promptTokens / 1_000_000) * Number(llm.input_cost_per_1m || 0) +
      (result.completionTokens / 1_000_000) * Number(llm.output_cost_per_1m || 0);

    // If model requested tool calls, execute them sequentially with approval support
    if (result.toolCalls.length > 0) {
      visibleHistory.push({ role: 'assistant', content: result.text, tool_calls: result.toolCalls });

      for (const tc of result.toolCalls) {
        const matchedToolMeta = assembled.tools.find((t) => t.name === tc.name);
        const dbTool =
          matchedToolMeta?.source === 'local'
            ? await db('tools').where({ name: tc.name }).first()
            : null;

        const [toolMsgId] = await db('messages').insert({
          session: sessionId,
          role: 'tool',
          agent: agent.id,
          to_agent: null,
          tool: dbTool?.id ?? null,
          tool_call_id: tc.id,
          tool_args_json: JSON.stringify(tc.arguments),
          visibility: 'internal_tool',
          status: matchedToolMeta?.require_approval ? 'pending_approval' : 'completed',
          content: `Invoking ${tc.name}...`,
          prompt_tokens: 0,
          completion_tokens: 0,
          token_count: 0,
          estimated_cost_usd: 0,
          latency_ms: 0,
        });

        emitSessionEvent(sessionId, 'tool_call_requested', {
          message_id: toolMsgId,
          agent_id: agent.id,
          agent_name: agent.name,
          tool_name: tc.name,
          arguments: tc.arguments,
          require_approval: Boolean(matchedToolMeta?.require_approval),
        });

        const requestApproval = async (toolName: string, parsedArgs: Record<string, unknown>) => {
          await db('sessions').where({ id: sessionId }).update({ status: 'awaiting_approval', updated_at: db.fn.now() });
          emitSessionEvent(sessionId, 'approval_required', {
            message_id: toolMsgId,
            agent_id: agent.id,
            agent_name: agent.name,
            tool_name: toolName,
            arguments: parsedArgs,
          });
          const decision = await new Promise<{ approved: boolean; feedback?: string }>((resolve) => {
            pendingApprovals.set(`${sessionId}:${toolMsgId}`, { resolve });
          });
          await db('sessions').where({ id: sessionId }).update({ status: 'running', updated_at: db.fn.now() });
          return decision;
        };

        let toolOutcome: { ok: boolean; rejected?: boolean; output: string };

        if (matchedToolMeta?.source === 'mcp' && matchedToolMeta.mcp_id) {
          // Remote MCP tool execution with optional approval gate
          if (matchedToolMeta.require_approval) {
            const decision = await requestApproval(tc.name, tc.arguments);
            if (!decision.approved) {
              toolOutcome = {
                ok: false,
                rejected: true,
                output: JSON.stringify({
                  status: 'prevented_by_user',
                  message: decision.feedback || `User prevented remote MCP tool "${tc.name}".`,
                }),
              };
            } else {
              const mcp = await db('mcps').where({ id: matchedToolMeta.mcp_id }).first();
              const remoteName = tc.name.split('__').slice(2).join('__');
              try {
                const out = await invokeRemoteMcpTool(mcp, remoteName, tc.arguments);
                toolOutcome = { ok: true, output: out };
              } catch (err) {
                toolOutcome = { ok: false, output: JSON.stringify({ error: (err as Error).message }) };
              }
            }
          } else {
            const mcp = await db('mcps').where({ id: matchedToolMeta.mcp_id }).first();
            const remoteName = tc.name.split('__').slice(2).join('__');
            try {
              const out = await invokeRemoteMcpTool(mcp, remoteName, tc.arguments);
              toolOutcome = { ok: true, output: out };
            } catch (err) {
              toolOutcome = { ok: false, output: JSON.stringify({ error: (err as Error).message }) };
            }
          }
        } else {
          // Local 8-step tool execution pipeline
          toolOutcome = await executeLocalToolPipeline({
            toolName: tc.name,
            rawArgs: tc.arguments,
            permittedToolNames: localToolNames,
            ctx: toolCtx,
            requestApproval,
          });
        }

        await db('messages')
          .where({ id: toolMsgId })
          .update({
            status: toolOutcome.rejected ? 'rejected' : toolOutcome.ok ? 'completed' : 'error',
            content: toolOutcome.output,
            token_count: estimateTextTokens(toolOutcome.output),
          });

        emitSessionEvent(sessionId, 'tool_result', {
          message_id: toolMsgId,
          agent_id: agent.id,
          agent_name: agent.name,
          tool_name: tc.name,
          ok: toolOutcome.ok,
          rejected: Boolean(toolOutcome.rejected),
          output: toolOutcome.output,
        });

        visibleHistory.push({
          role: 'tool',
          name: tc.name,
          tool_call_id: tc.id,
          content: toolOutcome.output,
        });
      }
      continue;
    }

    // Final text/JSON response for this turn
    finalText = result.text || '';

    // Validate JSON output schema if agent requires JSON
    if (agent.output_type === 'json' && agent.output_schema && round === 0) {
      try {
        JSON.parse(finalText);
      } catch {
        visibleHistory.push({ role: 'assistant', content: finalText });
        visibleHistory.push({
          role: 'user',
          content: 'Your previous response was not valid JSON. Return ONLY valid JSON matching the required schema.',
        });
        continue;
      }
    }

    const totalMsgTokens = result.promptTokens + result.completionTokens;
    const [assistantMsgId] = await db('messages').insert({
      session: sessionId,
      role: 'assistant',
      agent: agent.id,
      to_agent: params.toAgentId ?? null,
      tool: null,
      visibility: params.visibility ?? 'user_facing',
      status: 'completed',
      content: finalText,
      prompt_tokens: result.promptTokens,
      completion_tokens: result.completionTokens,
      token_count: totalMsgTokens,
      estimated_cost_usd: costUsd,
      latency_ms: result.latencyMs,
    });

    emitSessionEvent(sessionId, 'agent_completed', {
      message_id: assistantMsgId,
      agent_id: agent.id,
      agent_name: agent.name,
      content: finalText,
      visibility: params.visibility ?? 'user_facing',
      prompt_tokens: result.promptTokens,
      completion_tokens: result.completionTokens,
      estimated_cost_usd: costUsd,
      latency_ms: result.latencyMs,
    });

    break;
  }

  return finalText;
}

/**
 * Starts a full multi-agent orchestration run for a user message inside a session.
 * Dispatches according to team type: Sequential, Hierarchical, or Autonomous.
 */
export async function runTeamSession(sessionId: number, userPrompt: string): Promise<void> {
  const session = await db('sessions').where({ id: sessionId }).first();
  if (!session) throw new Error(`Session ${sessionId} not found`);
  if (activeRuns.has(sessionId)) {
    throw new Error('A run is already active for this session.');
  }

  const team = await db('teams').where({ id: session.team }).first();
  if (!team) throw new Error(`Team ${session.team} not found`);

  const workers = await db('teams_agents')
    .join('agents', 'teams_agents.agent', 'agents.id')
    .where('teams_agents.team', team.id)
    .orderBy('teams_agents.order_index', 'asc')
    .select('agents.id', 'agents.name', 'agents.description', 'teams_agents.order_index');

  const controller = new AbortController();
  activeRuns.set(sessionId, controller);
  const settings = await getRawSettings();

  await db('sessions').where({ id: sessionId }).update({ status: 'running', updated_at: db.fn.now() });

  // Persist incoming user message
  const userTokens = estimateTextTokens(userPrompt);
  const [userMsgId] = await db('messages').insert({
    session: sessionId,
    role: 'user',
    agent: null,
    to_agent: null,
    visibility: 'user_facing',
    status: 'completed',
    content: userPrompt,
    token_count: userTokens,
  });

  emitSessionEvent(sessionId, 'run_started', {
    session_id: sessionId,
    user_message_id: userMsgId,
    team_name: team.name,
    team_type: team.type,
  });

  try {
    const spawnedByParent = new Map<number, Array<{ id: number; name: string; description: string | null }>>();

    // Shared create_subagent implementation bounded by max_subagent_depth
    const makeCreateSubagent =
      (parentAgentId: number, currentDepth: number): ToolContext['createSubagent'] =>
      async (subInput) => {
        if (currentDepth >= (settings.max_subagent_depth ?? 2)) {
          throw new Error(`Maximum subagent recursion depth (${settings.max_subagent_depth}) reached.`);
        }
        const parentAgent = await db('agents').where({ id: parentAgentId }).first();
        let targetLlm = parentAgent.llm;
        if (subInput.llm_id) {
          const requestedLlm = await db('llms').where({ id: subInput.llm_id }).first();
          if (!requestedLlm || requestedLlm.type !== 'normal') {
            throw new Error(`Requested llm_id ${subInput.llm_id} is not a valid normal chat LLM.`);
          }
          targetLlm = requestedLlm.id;
        }
        const uniqueName = `${subInput.name}_${Date.now().toString().slice(-4)}`;
        const [subId] = await db('agents').insert({
          name: uniqueName,
          description: subInput.description,
          llm: targetLlm,
          directions: subInput.directions,
          output_type: 'text',
          temperature: 0.5,
          is_system: false,
          note: `Session subagent spawned by ${parentAgent.name}`,
        });

        // Inherit strictly a subset of parent tools
        const parentToolRows = await db('agents_tools')
          .join('tools', 'agents_tools.tool', 'tools.id')
          .where('agents_tools.agent', parentAgentId)
          .select('tools.id', 'tools.name');

        const allowedSubset = subInput.tool_names?.length
          ? parentToolRows.filter((t) => subInput.tool_names!.includes(t.name))
          : parentToolRows;

        for (const t of allowedSubset) {
          await db('agents_tools').insert({ agent: subId, tool: t.id }).onConflict(['agent', 'tool']).ignore();
        }

        const list = spawnedByParent.get(parentAgentId) || [];
        list.push({ id: subId, name: uniqueName, description: subInput.description });
        spawnedByParent.set(parentAgentId, list);

        return { id: subId, name: uniqueName, inherited_tools: allowedSubset.map((t) => t.name) };
      };

    // Helper to resolve contacts, team workers, and spawned subagents cleanly across workflows
    const makeScopedContactInvoker = (opts: {
      caller: { id: number; name: string };
      teamPool: Array<{ id: number; name: string; description: string | null }>;
      allowContactsTable: boolean;
      excludeCoworkers: boolean;
      currentDepth: number;
      sendTeamMessage?: ToolContext['sendTeamMessage'];
      onTurnIncrement?: () => string | null;
    }): NonNullable<ToolContext['invokeContact']> => {
      return async ({ targetAgentName, mode, prompt }) => {
        const limitMsg = opts.onTurnIncrement?.();
        if (limitMsg) return limitMsg;

        const normalized = targetAgentName.trim().toLowerCase();
        const ownSubagents = spawnedByParent.get(opts.caller.id) || [];

        let target: { id: number; name: string; description: string | null } | undefined =
          ownSubagents.find((s) => s.name.toLowerCase() === normalized) ||
          opts.teamPool.find((w) => w.name.toLowerCase() === normalized && w.id !== opts.caller.id);

        if (!target && opts.allowContactsTable) {
          const contactRow = await db('agents_contacts')
            .join('agents', 'agents_contacts.contact', 'agents.id')
            .where('agents_contacts.agent', opts.caller.id)
            .andWhere('agents_contacts.ask_or_delegate', mode)
            .whereRaw('LOWER(agents.name) = ?', [normalized])
            .select('agents.id', 'agents.name', 'agents.description')
            .first();
          if (contactRow) target = contactRow;
        }

        if (!target) {
          const available = [
            ...opts.teamPool.filter((w) => w.id !== opts.caller.id).map((w) => w.name),
            ...ownSubagents.map((s) => s.name),
          ];
          throw new Error(
            `Target agent "${targetAgentName}" is not reachable via "${mode}".${available.length ? ` Available: ${available.join(', ')}` : ''}`
          );
        }

        await db('messages').insert({
          session: sessionId,
          role: 'assistant',
          agent: opts.caller.id,
          to_agent: target.id,
          visibility: 'private',
          status: 'completed',
          content: `[${mode.toUpperCase()} -> ${target.name}]: ${prompt}`,
          token_count: estimateTextTokens(prompt),
        });

        emitSessionEvent(sessionId, 'inter_agent_message', {
          from_agent: opts.caller.name,
          to_agent: target.name,
          visibility: 'private',
          content: prompt,
        });

        return executeAgentTurn({
          sessionId,
          agentId: target.id,
          team,
          roleInstructions: opts.excludeCoworkers
            ? `You are reporting ONLY to "${opts.caller.name}". Complete the assigned ${mode} and return a clear result.`
            : `Respond clearly to "${opts.caller.name}" regarding this ${mode} request.`,
          incomingPrompt: prompt,
          visibility: 'private',
          toAgentId: opts.caller.id,
          overrideWorkers: !opts.excludeCoworkers && opts.teamPool.length > 1 ? opts.teamPool : undefined,
          excludeCoworkers: opts.excludeCoworkers,
          subagentDepth: opts.currentDepth + 1,
          signal: controller.signal,
          invokeContact: makeScopedContactInvoker({
            caller: target,
            teamPool: opts.excludeCoworkers ? [] : opts.teamPool,
            allowContactsTable: !opts.excludeCoworkers,
            excludeCoworkers: opts.excludeCoworkers,
            currentDepth: opts.currentDepth + 1,
            sendTeamMessage: opts.sendTeamMessage,
          }),
          sendTeamMessage: opts.sendTeamMessage,
          createSubagent: makeCreateSubagent(target.id, opts.currentDepth + 1),
        });
      };
    };

    // 1. SEQUENTIAL WORKFLOW
    if (team.type === 'Sequential') {
      if (workers.length === 0) throw new Error('Sequential team has no worker agents.');

      let currentInput = userPrompt;
      let idx = 0;
      let handoffs = 0;
      const maxHandoffs = Number(team.max_handoffs || 12);

      while (idx < workers.length) {
        if (controller.signal.aborted) break;
        const worker = workers[idx];
        const prevWorker = idx > 0 ? workers[idx - 1] : null;
        const nextWorker = idx < workers.length - 1 ? workers[idx + 1] : null;

        const roleInstructions = [
          `You are step ${idx + 1} of ${workers.length} in a Sequential pipeline.`,
          prevWorker ? `Previous agent: ${prevWorker.name}.` : 'You are the first agent receiving the user request.',
          nextWorker
            ? `Next agent: ${nextWorker.name}. Produce output ready for ${nextWorker.name}.`
            : 'You are the final agent in the pipeline; deliver the final answer to the user.',
          prevWorker && handoffs < maxHandoffs
            ? `If the previous agent's output is incomplete, you may start your response with [RETURN_TO_PREVIOUS] and state what needs revision.`
            : '',
        ]
          .filter(Boolean)
          .join(' ');

        const output = await executeAgentTurn({
          sessionId,
          agentId: worker.id,
          team,
          roleInstructions,
          incomingPrompt: currentInput,
          visibility: nextWorker ? 'public_directed' : 'user_facing',
          toAgentId: nextWorker ? nextWorker.id : null,
          additionalWorkers: prevWorker ? [prevWorker] : undefined,
          signal: controller.signal,
          invokeContact: makeScopedContactInvoker({
            caller: worker,
            teamPool: prevWorker ? [prevWorker] : [],
            allowContactsTable: true,
            excludeCoworkers: false,
            currentDepth: 0,
          }),
          createSubagent: makeCreateSubagent(worker.id, 0),
        });

        if (prevWorker && output.includes('[RETURN_TO_PREVIOUS]') && handoffs < maxHandoffs) {
          handoffs += 1;
          currentInput = `Revision requested by ${worker.name}:\n${output.replace('[RETURN_TO_PREVIOUS]', '').trim()}`;
          idx -= 1;
        } else {
          currentInput = output;
          idx += 1;
        }
      }
    }

    // 2. HIERARCHICAL WORKFLOW
    else if (team.type === 'Hierarchical') {
      if (!team.leader_agent) throw new Error('Hierarchical team requires a leader_agent.');
      const leader = await db('agents').where({ id: team.leader_agent }).first();

      await executeAgentTurn({
        sessionId,
        agentId: leader.id,
        team,
        roleInstructions: `You are the Leader Agent overseeing ${workers.length} isolated worker(s). Break down complex tasks using "delegate" or "ask", synthesize their results, and deliver the final answer to the user.`,
        incomingPrompt: userPrompt,
        visibility: 'user_facing',
        overrideWorkers: workers,
        signal: controller.signal,
        invokeContact: makeScopedContactInvoker({
          caller: leader,
          teamPool: workers,
          allowContactsTable: true,
          excludeCoworkers: true,
          currentDepth: 0,
        }),
        createSubagent: makeCreateSubagent(leader.id, 0),
      });
    }

    // 3. AUTONOMOUS WORKFLOW
    else if (team.type === 'Autonomous') {
      if (workers.length === 0) throw new Error('Autonomous team has no agents.');

      const maxTurns = Number(team.max_turns || 20);
      let turnCount = 0;
      let nextSpeakerIdx = 0;
      let promptForNext = userPrompt;
      let completed = false;

      const makeSendTeamMessage =
        (sender: { id: number; name: string }): ToolContext['sendTeamMessage'] =>
        async ({ target, visibility, content }) => {
          const targetWorker =
            target.toLowerCase() === 'all'
              ? null
              : workers.find((w) => w.name.toLowerCase() === target.toLowerCase()) || null;

          if (target.toLowerCase() !== 'all' && !targetWorker) {
            throw new Error(
              `Teammate "${target}" not found in team. Available teammates: ${workers.map((w) => w.name).join(', ')}, or "all".`
            );
          }

          await db('messages').insert({
            session: sessionId,
            role: 'assistant',
            agent: sender.id,
            to_agent: targetWorker?.id ?? null,
            visibility,
            status: 'completed',
            content,
            token_count: estimateTextTokens(content),
          });

          emitSessionEvent(sessionId, 'inter_agent_message', {
            from_agent: sender.name,
            to_agent: targetWorker?.name ?? 'all',
            visibility,
            content,
          });
          return `Message delivered (${visibility}) to ${targetWorker?.name ?? 'all teammates'}.`;
        };

      while (!completed && turnCount < Math.min(maxTurns, workers.length * 2)) {
        if (controller.signal.aborted) break;
        const speaker = workers[nextSpeakerIdx % workers.length];
        turnCount += 1;

        const speakerSendMsg = makeSendTeamMessage(speaker);
        const out = await executeAgentTurn({
          sessionId,
          agentId: speaker.id,
          team,
          roleInstructions: `You are in an Autonomous peer team with: ${workers.map((w) => w.name).join(', ')}. Use send_message (private or public), ask, or delegate if peer input is needed. When the team has a complete final answer for the user, include [FINAL_ANSWER] in your response.`,
          incomingPrompt: promptForNext,
          visibility: 'user_facing',
          overrideWorkers: workers,
          signal: controller.signal,
          invokeContact: makeScopedContactInvoker({
            caller: speaker,
            teamPool: workers,
            allowContactsTable: true,
            excludeCoworkers: false,
            currentDepth: 0,
            sendTeamMessage: speakerSendMsg,
            onTurnIncrement: () => {
              if (turnCount >= maxTurns) {
                return `Team max_turns (${maxTurns}) reached; wrap up and provide final output.`;
              }
              turnCount += 1;
              return null;
            },
          }),
          sendTeamMessage: speakerSendMsg,
          createSubagent: makeCreateSubagent(speaker.id, 0),
        });

        if (out.includes('[FINAL_ANSWER]') || workers.length === 1 || turnCount >= workers.length) {
          completed = true;
        } else {
          promptForNext = `Continue collaboration based on ${speaker.name}'s latest output:\n${out}`;
          nextSpeakerIdx += 1;
        }
      }
    }

    await db('sessions').where({ id: sessionId }).update({ status: 'idle', updated_at: db.fn.now() });
    const telemetry = await computeSessionTelemetry(sessionId);
    emitSessionEvent(sessionId, 'run_completed', { session_id: sessionId, telemetry });
  } catch (err) {
    const errMsg = (err as Error).message || 'Orchestration run failed';
    await db('sessions').where({ id: sessionId }).update({ status: 'error', updated_at: db.fn.now() });
    await db('messages').insert({
      session: sessionId,
      role: 'system',
      visibility: 'user_facing',
      status: 'error',
      content: `Run error: ${errMsg}`,
    });
    emitSessionEvent(sessionId, 'run_error', { session_id: sessionId, error: errMsg });
  } finally {
    activeRuns.delete(sessionId);
  }
}
