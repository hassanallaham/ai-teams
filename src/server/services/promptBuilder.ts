import Handlebars from 'handlebars';
import { db } from '../db/connection';
import { McpToolDef } from '../../shared/types';

/**
 * Register custom Handlebars helpers safely with triple-stash compatibility.
 */
const hbs = Handlebars.create();

hbs.registerHelper('eq', (a: unknown, b: unknown) => a === b);
hbs.registerHelper('neq', (a: unknown, b: unknown) => a !== b);
hbs.registerHelper('json', (obj: unknown) => JSON.stringify(obj, null, 2));
hbs.registerHelper('join', (arr: unknown, sep = ', ') =>
  Array.isArray(arr) ? arr.join(typeof sep === 'string' ? sep : ', ') : ''
);

/**
 * Corrected Master System Prompt Template (triple-stash prevents HTML escaping of quotes/braces).
 */
export const MASTER_SYSTEM_PROMPT_TEMPLATE = `{{#if directions}}
{{{directions}}}
{{/if}}

{{#if team}}
## Team Context
You are part of team "{{{team.name}}}" (Workflow Mode: {{team.type}}).
{{{team.role_instructions}}}
{{/if}}

{{#if compacted_history}}
## Prior Conversation Summary
{{{compacted_history}}}
{{/if}}

{{#if skills}}
## Active Skills
{{#each skills}}
### Skill: {{{this.name}}}
{{{this.content}}}
{{/each}}
{{/if}}

{{#if has_ask_tool}}
{{#if ask_coworkers}}
## Coworkers You Can Ask
Direct your question to the suitable coworker chosen depending on its expertise and description:
{{#each ask_coworkers}}
- {{{this.name}}}: {{{this.description}}}
{{/each}}
{{/if}}
{{/if}}

{{#if has_delegate_tool}}
{{#if delegate_coworkers}}
## Coworkers You Can Delegate To
Delegate subtasks to the suitable coworker chosen depending on its expertise and description:
{{#each delegate_coworkers}}
- {{{this.name}}}: {{{this.description}}}
{{/each}}
{{/if}}
{{/if}}

{{#if tools}}
## Available Tools
{{#each tools}}
- {{{this.name}}}: {{{this.description}}} | Parameters: {{{this.schema_signature}}}
{{/each}}
{{/if}}

{{#if output_directions}}
## Output Instructions
{{{output_directions}}}
{{/if}}

{{#if output_schema}}
{{#if (eq output_type "json")}}
Your response MUST be valid JSON that strictly complies with the following schema/template:
\`\`\`json
{{{output_schema}}}
\`\`\`
{{else}}
Your response MUST strictly comply with the following template:
{{{output_schema}}}
{{/if}}
{{/if}}`;

const compiledTemplate = hbs.compile(MASTER_SYSTEM_PROMPT_TEMPLATE, { noEscape: true });

export interface PromptToolSummary {
  name: string;
  description: string;
  schema_signature: string;
  json_schema: Record<string, unknown>;
  require_approval: boolean;
  source: 'local' | 'mcp';
  mcp_id?: number;
}

export interface AssembledPromptResult {
  systemPrompt: string;
  estimatedTokens: number;
  tools: PromptToolSummary[];
  skills: Array<{ id: number; name: string; content: string }>;
  askCoworkers: Array<{ id: number; name: string; description: string | null }>;
  delegateCoworkers: Array<{ id: number; name: string; description: string | null }>;
}

/**
 * Rough token estimator (~4 characters per token) for prompt preview and compaction heuristics.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Resolves all active tools, remote MCP tools, skills, contacts, and team context
 * for an agent and compiles the Handlebars system prompt.
 */
export async function buildAgentSystemPrompt(params: {
  agentId: number;
  teamContext?: {
    id: number;
    name: string;
    type: 'Sequential' | 'Hierarchical' | 'Autonomous';
    role_instructions: string;
    overrideWorkers?: Array<{ id: number; name: string; description: string | null }>;
    additionalWorkers?: Array<{ id: number; name: string; description: string | null }>;
    excludeCoworkers?: boolean;
  } | null;
  compactedHistory?: string | null;
}): Promise<AssembledPromptResult> {
  const agent = await db('agents').where({ id: params.agentId }).first();
  if (!agent) {
    throw new Error(`Agent ${params.agentId} not found`);
  }

  // 1. Local active tools assigned to agent
  const localToolRows = await db('agents_tools')
    .join('tools', 'agents_tools.tool', 'tools.id')
    .where('agents_tools.agent', params.agentId)
    .andWhere('tools.is_active', 1)
    .select('tools.*');

  const tools: PromptToolSummary[] = localToolRows.map((t) => {
    let parsedSchema: Record<string, unknown> = { type: 'object', properties: {} };
    try {
      if (t.inputs_schema_json) parsedSchema = JSON.parse(t.inputs_schema_json);
    } catch {
      // keep default empty object schema
    }
    return {
      name: t.name,
      description: t.description,
      schema_signature: JSON.stringify(parsedSchema),
      json_schema: parsedSchema,
      require_approval: Boolean(t.require_approval),
      source: 'local',
    };
  });

  // 2. Remote MCP tools permitted for agent
  const mcpRows = await db('agents_mcps')
    .join('mcps', 'agents_mcps.mcp', 'mcps.id')
    .where('agents_mcps.agent', params.agentId)
    .andWhere('mcps.is_enabled', 1)
    .select('mcps.*', 'agents_mcps.require_approval_override');

  for (const mcp of mcpRows) {
    let discovered: McpToolDef[] = [];
    try {
      discovered = JSON.parse(mcp.cached_tools_json || '[]');
    } catch {
      discovered = [];
    }
    for (const mt of discovered) {
      const qualifiedName = `mcp__${mcp.name}__${mt.name}`;
      const schemaObj = mt.inputSchema || { type: 'object', properties: {} };
      tools.push({
        name: qualifiedName,
        description: `[MCP: ${mcp.display_name}] ${mt.description || mt.name}`,
        schema_signature: JSON.stringify(schemaObj),
        json_schema: schemaObj,
        require_approval: Boolean(mcp.require_approval_override ?? false),
        source: 'mcp',
        mcp_id: mcp.id,
      });
    }
  }

  // 3. Enabled skills assigned to agent
  const skillRows = await db('agents_skills')
    .join('skills', 'agents_skills.skill', 'skills.id')
    .where('agents_skills.agent', params.agentId)
    .andWhere('skills.is_enabled', 1)
    .select('skills.id', 'skills.name', 'skills.content');

  // 4. Contacts (or team-derived coworkers)
  let askCoworkers: Array<{ id: number; name: string; description: string | null }> = [];
  let delegateCoworkers: Array<{ id: number; name: string; description: string | null }> = [];

  if (!params.teamContext?.excludeCoworkers) {
    if (params.teamContext?.overrideWorkers) {
      askCoworkers = params.teamContext.overrideWorkers.filter((w) => w.id !== params.agentId);
      delegateCoworkers = [...askCoworkers];
    } else {
      const contactRows = await db('agents_contacts')
        .join('agents', 'agents_contacts.contact', 'agents.id')
        .where('agents_contacts.agent', params.agentId)
        .select('agents.id', 'agents.name', 'agents.description', 'agents_contacts.ask_or_delegate');

      askCoworkers = contactRows
        .filter((c) => c.ask_or_delegate === 'ask')
        .map((c) => ({ id: c.id, name: c.name, description: c.description }));
      delegateCoworkers = contactRows
        .filter((c) => c.ask_or_delegate === 'delegate')
        .map((c) => ({ id: c.id, name: c.name, description: c.description }));
    }

    if (params.teamContext?.additionalWorkers?.length) {
      const dedupe = (list: Array<{ id: number; name: string; description: string | null }>) => {
        const seen = new Set<number>();
        return list.filter((item) => {
          if (item.id === params.agentId || seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      };
      askCoworkers = dedupe([...askCoworkers, ...params.teamContext.additionalWorkers]);
      delegateCoworkers = dedupe([...delegateCoworkers, ...params.teamContext.additionalWorkers]);
    }
  }

  const toolNames = new Set(tools.map((t) => t.name));
  const rendered = compiledTemplate({
    directions: agent.directions,
    team: params.teamContext || null,
    compacted_history: params.compactedHistory || null,
    skills: skillRows,
    has_ask_tool: toolNames.has('ask'),
    has_delegate_tool: toolNames.has('delegate'),
    ask_coworkers: askCoworkers,
    delegate_coworkers: delegateCoworkers,
    tools,
    output_directions: agent.output_directions,
    output_schema: agent.output_schema,
    output_type: agent.output_type,
  })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    systemPrompt: rendered,
    estimatedTokens: estimateTextTokens(rendered),
    tools,
    skills: skillRows,
    askCoworkers,
    delegateCoworkers,
  };
}
