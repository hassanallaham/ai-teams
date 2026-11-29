/**
 * Shared TypeScript types for ai-teams frontend and backend.
 * Keeps REST payloads, SSE events, and database DTOs synchronized.
 */

export type ProviderCompatibility = 'openai' | 'anthropic' | 'google' | 'none';
export type LlmType = 'normal' | 'embedder' | 'reranker';
export type McpTransport = 'streamable_http' | 'sse';
export type McpAuthType = 'none' | 'bearer' | 'api_key_header' | 'custom_headers';
export type SkillSourceType = 'manual' | 'url';
export type AgentOutputType = 'text' | 'json';
export type ContactRelationType = 'ask' | 'delegate';
export type TeamWorkflowType = 'Sequential' | 'Hierarchical' | 'Autonomous';
export type SessionStatus = 'idle' | 'running' | 'awaiting_approval' | 'error';
export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';
export type MessageVisibility =
  | 'user_facing'
  | 'public_broadcast'
  | 'public_directed'
  | 'private'
  | 'internal_tool';
export type MessageStatus =
  | 'streaming'
  | 'completed'
  | 'pending_approval'
  | 'rejected'
  | 'error';

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: PaginationMeta;
}

export interface ProviderRecord {
  id: number;
  provider_id: string;
  display_name: string;
  base_url: string;
  api_key_masked: string | null;
  has_api_key: boolean;
  compatible_with: ProviderCompatibility;
  is_local: boolean;
  is_mock: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface LlmRecord {
  id: number;
  provider: number;
  provider_name?: string;
  llm_id: string;
  display_name: string;
  type: LlmType;
  dimensions: number | null;
  context_size: number;
  is_reasoner: boolean;
  has_vision_capability: boolean;
  trained_tool_calling: boolean;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
  description: string | null;
}

export interface ToolRecord {
  id: number;
  name: string;
  description: string;
  source: 'builtin' | 'custom_file';
  file_path: string | null;
  require_approval: boolean;
  inputs_schema_json: string | null;
  is_active: boolean;
  updated_at: string;
}

export interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpRecord {
  id: number;
  name: string;
  display_name: string;
  transport: McpTransport;
  endpoint_url: string;
  auth_type: McpAuthType;
  has_auth_config: boolean;
  cached_tools: McpToolDef[];
  is_enabled: boolean;
  last_synced_at: string | null;
  description: string | null;
}

export interface SkillRecord {
  id: number;
  name: string;
  description: string | null;
  source_type: SkillSourceType;
  source_url: string | null;
  content: string;
  version: string;
  is_enabled: boolean;
  last_fetched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentContactLink {
  contact: number;
  contact_name?: string;
  contact_description?: string | null;
  ask_or_delegate: ContactRelationType;
}

export interface AgentMcpLink {
  mcp: number;
  mcp_name?: string;
  require_approval_override: boolean | null;
}

export interface AgentRecord {
  id: number;
  name: string;
  description: string | null;
  llm: number;
  llm_name?: string;
  directions: string | null;
  output_schema: string | null;
  output_type: AgentOutputType;
  output_directions: string | null;
  max_output: number | null;
  temperature: number;
  is_system: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
  tool_ids?: number[];
  tools?: { id: number; name: string; description: string; require_approval: boolean }[];
  mcp_links?: AgentMcpLink[];
  skill_ids?: number[];
  skills?: { id: number; name: string; description: string | null }[];
  contacts?: AgentContactLink[];
}

export interface TeamWorkerLink {
  agent: number;
  agent_name?: string;
  agent_description?: string | null;
  order_index: number;
}

export interface TeamRecord {
  id: number;
  name: string;
  description: string | null;
  type: TeamWorkflowType;
  leader_agent: number | null;
  leader_agent_name?: string | null;
  max_turns: number;
  max_handoffs: number;
  created_at: string;
  updated_at: string;
  workers?: TeamWorkerLink[];
}

export interface MemoryRecord {
  id: number;
  agent: number;
  agent_name?: string;
  category: string | null;
  tags: string[];
  memo: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface SessionRecord {
  id: number;
  title: string;
  team: number;
  team_name?: string;
  team_type?: TeamWorkflowType;
  status: SessionStatus;
  compaction_threshold_pct: number;
  created_at: string;
  updated_at: string;
}

export interface MessageRecord {
  id: number;
  session: number;
  role: MessageRole;
  agent: number | null;
  agent_name?: string | null;
  to_agent: number | null;
  to_agent_name?: string | null;
  tool: number | null;
  tool_name?: string | null;
  tool_call_id: string | null;
  tool_args_json: string | null;
  visibility: MessageVisibility;
  status: MessageStatus;
  content: string;
  prompt_tokens: number;
  completion_tokens: number;
  token_count: number;
  estimated_cost_usd: number;
  latency_ms: number;
  created_at: string;
}

export interface CompactionRecord {
  id: number;
  session: number;
  agent: number | null;
  up_to_message_id: number;
  history: string;
  tokens_before: number;
  tokens_after: number;
  created_at: string;
}

export interface AppSettings {
  workspace_root_path: string;
  search_provider: 'duckduckgo' | 'brave' | 'tavily' | 'serper' | 'searxng';
  search_api_key_masked?: string | null;
  has_search_api_key?: boolean;
  searxng_url: string;
  memories_agent_llm_id: number | null;
  default_compaction_threshold_pct: number;
  max_subagent_depth: number;
  default_page_size: number;
}

export interface SessionTelemetry {
  session_id: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_tokens: number;
  total_cost_usd: number;
  uncompacted_tokens: number;
  context_limit_tokens: number;
  context_usage_pct: number;
  compaction_count: number;
  by_agent: Array<{
    agent_id: number | null;
    agent_name: string;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost_usd: number;
    message_count: number;
  }>;
}
