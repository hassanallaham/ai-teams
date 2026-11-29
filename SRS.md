# Software Requirements Specification (SRS) — `ai-teams`

**Document Version:** 1.0  
**Project Name:** `ai-teams`  
**Target Stack:** Node.js, Express, Knex, SQLite (`better-sqlite3`, `sqlite-vec`), Zod, Handlebars, React (TypeScript, Tailwind CSS)  
**Scope:** Version 1 (Full Core Platform + Enhanced Tooling & Telemetry) & Version 2 Roadmap (Knowledge Base & Agentic Hybrid RAG)

---

## 1. Introduction

### 1.1 Purpose
This Software Requirements Specification (SRS) defines the complete functional, architectural, database, API, security, and user-interface requirements for **`ai-teams`**, a modular and extensible web application for designing, configuring, and orchestrating multi-agent AI teams. It also serves as a formal logical audit of the initial specification draft, documenting all detected inconsistencies, schema defects, and template errors alongside their engineered corrections.

### 1.2 Product Overview
`ai-teams` is a full-stack Single Page Application (SPA) powered by a React frontend and a Node.js/Express + SQLite backend. Users can register cloud, local, or mock LLM providers; manage unified LLM definitions (`normal`, `embedder`, `reranker`); register remote Model Context Protocol (MCP) servers; import or author reusable agent skills; manage hot-reloaded local tools; configure memory-enabled agents; assemble teams with `Sequential`, `Hierarchical`, or `Autonomous` workflows; and run real-time streaming chat sessions with human-in-the-loop tool approval and automatic context compaction.

### 1.3 Definitions & Acronyms
| Term | Definition |
| :--- | :--- |
| **Provider** | An API endpoint configuration (cloud, local runtime, or built-in mock) supplying access to one or more LLMs. |
| **Unified LLM** | A model record typed as `normal` (chat/reasoning), `embedder` (vector generation with `dimensions`), or `reranker` (relevance scoring). |
| **Tool** | A modular TypeScript/JavaScript capability synced from a watched directory on disk, validated with Zod, and optionally gated by human approval. |
| **Remote MCP** | A remote Model Context Protocol server accessed over Streamable HTTP or SSE (not spawned as a local child process). |
| **Skill** | A reusable Markdown/YAML instruction bundle imported from an internet URL or authored manually and selectively attached to agents. |
| **Team** | An orchestrated group of agents operating under `Sequential`, `Hierarchical`, or `Autonomous` execution semantics. |
| **Compaction** | Summarization of older session messages into a checkpoint record (`up_to_message_id`) to stay within an LLM's context window. |

---

## 2. Logical Evaluation & Audit of Original Draft

Before defining the target specification, the original draft (`ai-teams1_be2b2324.txt`) was audited for relational integrity, runtime feasibility, prompt-engine validity, and security. All corrections below are **mandatory** in Version 1.

| # | Area | Logical Error / Gap in Draft | Correction Applied in SRS |
| :--- | :--- | :--- | :--- |
| **L1** | `teams_agents` FK | `teams_agents.team` erroneously referenced `agents(id)` instead of `teams(id)`, making team membership invalid. | Fix `teams_agents.team` to reference `teams(id) ON UPDATE CASCADE ON DELETE CASCADE`. |
| **L2** | `sessions.team` FK | `sessions.team` erroneously self-referenced `sessions(id)` instead of `teams(id)`. | Fix `sessions.team` to reference `teams(id) ON UPDATE CASCADE ON DELETE CASCADE`. |
| **L3** | Sequential Ordering & Leader Constraints | `teams_agents` lacked an ordering column for `Sequential` pipelines, and `agent <> team.leader_agent` was stated only as prose without mode validation. | Add `order_index INTEGER NOT NULL DEFAULT 0` to `teams_agents`; enforce `leader_agent IS NOT NULL` only when `type = 'Hierarchical'`, `leader_agent IS NULL` for `Sequential`/`Autonomous`, and reject `agent = team.leader_agent` via API + SQLite triggers. |
| **L4** | Soft Delete Mismatch | `delete_memory` requires a soft delete, but `memories` had no deletion flag or timestamp column. | Add `deleted_at DATETIME DEFAULT NULL` (and `is_deleted` derived/indexed query filter) to `memories`; exclude deleted records from standard queries while supporting restore/purge in UI. |
| **L5** | Missing Entities Named in Overview | Overview required managing `embedding LLMs`, `re-ranking LLMs`, `MCPs`, `skills`, and configurable `search_web` providers, but no tables or schemas existed. | Unify `llms` with `type ('normal' \| 'embedder' \| 'reranker')` and `dimensions`; add `mcps`, `agents_mcps`, `skills`, `agents_skills`, and `settings` tables. |
| **L6** | `providers.base_url` Over-Constraint | `base_url` had a `UNIQUE` constraint, blocking multiple API keys/profiles on the same provider endpoint or multiple mock providers. | Remove `UNIQUE` from `providers.base_url`; retain `UNIQUE` on `provider_id` and `display_name`. |
| **L7** | Agent LLM Type Safety | `agents.llm` could reference an `embedder` or `reranker` model instead of a chat-capable `normal` model. | Validate at API/service layer that `agents.llm` references an LLM where `type = 'normal'`. |
| **L8** | `agents_contacts` Key & Mode Precedence | `agents_contacts` lacked a primary key, lacked a self-contact check (`agent <> contact`), and conflicted ambiguously with `Hierarchical`/`Autonomous` team rules. | Add composite PK `(agent, contact, ask_or_delegate)`, `CHECK (agent <> contact)`, and define clear precedence rules per team mode (Section 4.7). |
| **L9** | `messages` & `compactions` Gaps | `messages` lacked `visibility` (private vs. public broadcast in `Autonomous` teams), `status`, `tool_call_id`, `tool_args`, and `token_count`; `compactions` lacked `id` PK and `up_to_message_id` watermark. | Add `id`, `up_to_message_id`, `tokens_before`, `tokens_after` to `compactions` so context assembly loads only uncompacted messages (`id > up_to_message_id`). Expand `messages` with `visibility`, `status`, `tool_call_id`, `tool_args`, and `token_count`. |
| **L10** | Handlebars Template Syntax & Escaping Bugs | Draft used `{{direction}}` (mismatching column `directions`), invalid syntax `{{#if output_type = "json"}}`, omitted `{{output_schema}}` inside the JSON branch, and used `{{...}}` which HTML-escapes JSON quotes to `&quot;`. | Standardize `{{{directions}}}`, register custom helper `{{#if (eq output_type "json")}}`, include `{{{output_schema}}}` in both branches, use triple-stash `{{{...}}}` to prevent HTML escaping, and inject Team Role, Skills, and MCP tools. |
| **L11** | History Injection Anti-Pattern | Injecting raw multi-turn chat history inside the system prompt degrades instruction adherence and breaks provider message-role semantics. | Keep *compacted summary* (`compactions.history`) in the system prompt (or summary system block) while sending uncompacted turns via native provider `messages[]` arrays. |
| **L12** | Tool Schema & Lifecycle Typos / Missing Sync State | Draft spelled `require_aproval`, duplicated step numbers (`5-, 4-, 5-, 6-`), and lacked behavior when a watched tool file is deleted (hard-deleting rows would break `messages.tool` FKs). | Standardize `require_approval`; define a clean 8-step execution pipeline; add `is_active`, `file_path`, `source`, and `inputs_schema_json` to `tools` so missing files mark `is_active = false` without breaking history. |
| **L13** | Unbounded Loops & Approval Blocking | `Sequential` backward feedback ("to the source precede agent") and `Autonomous` peer chat could infinite-loop; `require_approval` in streaming chat lacked a pause/resume protocol. | Add configurable `max_turns` / `max_handoffs` / `max_subagent_depth` guardrails and an explicit SSE + REST `awaiting_approval` pause/resume state machine. |
| **L14** | `memories_agent` Bootstrap & Recursion | `remind_me` delegates to `memories_agent`, which was unconfigured and risked calling `remind_me` recursively. | Seed a protected system `memories_agent` bound to a user-configured default normal LLM (in `settings`), restricted strictly to the 4 memory CRUD tools (excluding `remind_me`). |

---

## 3. System Architecture & Technology Stack

### 3.1 High-Level Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                        React SPA (Dark Default / Light)                      │
│  ┌────────────────┐  ┌────────────────────┐  ┌────────────────────────────┐  │
│  │ Paginated CRUD │  │ Team Workflow &    │  │ Live Streaming Chat (SSE), │  │
│  │ & Link Graph   │  │ Prompt Dry-Run Lab │  │ Tool Approval & Telemetry  │  │
│  └───────┬────────┘  └─────────┬──────────┘  └─────────────┬──────────────┘  │
└──────────┼─────────────────────┼───────────────────────────┼─────────────────┘
           │ REST JSON           │ REST JSON                 │ SSE + REST POST
┌──────────▼─────────────────────▼───────────────────────────▼─────────────────┐
│                     Node.js + Express Orchestration Server                   │
│  ┌────────────────┐  ┌────────────────────┐  ┌────────────────────────────┐  │
│  │ Tool Dir Watch │  │ Handlebars Prompt  │  │ Multi-Agent Team Engine    │  │
│  │ & Zod Validator│  │ & Context Builder  │  │ (Sequential/Hier/Auton)    │  │
│  └───────┬────────┘  └─────────┬──────────┘  └─────────────┬──────────────┘  │
│          │                     │                           │                 │
│  ┌───────▼─────────────────────▼───────────────────────────▼──────────────┐  │
│  │ Adapter Layer: Providers (OpenAI/Anthropic/Google/Local/Fake)          │  │
│  │ + Remote MCP Client (HTTP/SSE) + Web Search + Memories Agent Bridge    │  │
│  └──────────────────────────────────┬─────────────────────────────────────┘  │
└─────────────────────────────────────┼────────────────────────────────────────┘
                                      │ Knex + better-sqlite3 (+ sqlite-vec v2)
                       ┌──────────────▼──────────────┐
                       │  SQLite Database (WAL Mode) │
                       │  + Watched /tools Directory │
                       └─────────────────────────────┘
```

### 3.2 Package & Dependency Baseline
All packages must use the **latest stable versions** compatible with Node.js LTS and TypeScript:
- **Core Backend (Required):** `express`, `knex`, `better-sqlite3`, `sqlite-vec`, `dotenv`, `zod`, `handlebars`.
- **Supporting Backend (Recommended):** `cors`, `chokidar` (reliable cross-platform directory watching for `/tools`), `@modelcontextprotocol/sdk` (remote Streamable HTTP / SSE MCP client), `cheerio` + `@mozilla/readability` or `turndown` (for `fetch_url` HTML-to-Markdown extraction), `tsx` / `typescript`. *(v2 adds `pdf-parse` or `pdfjs-dist` for PDF ingestion).*
- **Core Frontend (Required):** `react`, `react-dom`, `tailwindcss` / `@tailwindcss/vite`, `lucide-react`.
- **Supporting Frontend (Recommended):** `react-router-dom` (deep-linkable entity views for clickable relational links), `react-markdown` + `remark-gfm` (chat/docs rendering).

### 3.3 Code Quality & Documentation Deliverables
- **Inline Code Documentation:** All modules, services, database migrations/seeds, tool definitions, prompt helpers, and React components must include clear JSDoc/TSDoc headers and concise explanatory comments detailing non-obvious orchestration, security, and state-transition logic.
- **`/docs` Directory:** The repository must include a `/docs` folder containing:
  1. `USER_MANUAL.md`: End-to-end guide for configuring providers, models, remote MCPs, skills, tools, agents, teams, chat sessions, approvals, compaction, export/import, and telemetry.
  2. `DEVELOPER_GUIDE.md`: Architecture overview, database ERD, custom tool authoring contract (`pre`/`execu`/`after`), Handlebars template variables/helpers, SSE event protocol, and fake provider testing guide.
  3. `API_REFERENCE.md`: Endpoint catalog with request/response payloads.

---

## 4. Functional Requirements (Version 1)

### 4.1 LLM Providers (`FR-1`)
- **FR-1.1:** Users shall perform full CRUD on LLM providers supporting cloud services (`OpenAI`, `Anthropic`, `Google`, OpenAI-compatible, Anthropic-compatible), local runtimes (`llama.cpp`, `Ollama`, `LM Studio`), and built-in **Fake/Mock Providers** for offline/automated testing.
- **FR-1.2:** Each provider stores `provider_id` (unique slug), `display_name` (unique), `base_url` (non-unique, allowing multiple accounts/keys per endpoint), `api_key` (encrypted or masked in UI/API responses), `compatible_with` (`"openai" | "anthropic" | "google" | "none"`), `is_local` (boolean), `is_mock` (boolean, default `false`), and `description`.
- **FR-1.3:** Users shall trigger a **"Test Connection"** action against any provider, validating reachability/authentication (or deterministic response for mock providers) without exposing raw `api_key` secrets to the frontend.
- **FR-1.4:** **Built-in Fake/Mock Provider (V1):** When `is_mock = true` (or using the seeded `fake-provider`), the adapter shall deterministically simulate streaming text, structured JSON output, reasoning traces, and tool-call requests based on configurable mock scenarios or prompt directives, enabling full workflow testing without external API costs.

### 4.2 Unified LLMs Registry (`FR-2`)
- **FR-2.1:** A single unified `llms` registry shall manage all model types via `type` enum: `"normal" | "embedder" | "reranker"`.
- **FR-2.2:** When `type = "embedder"`, `dimensions` (positive integer, e.g., `768`, `1536`, `3072`) is **required**. When `type` is `"normal"` or `"reranker"`, `dimensions` shall be `NULL`.
- **FR-2.3:** Each LLM links to `providers(id)` (`ON UPDATE CASCADE ON DELETE CASCADE`) and records `llm_id`, `display_name` (unique), `context_size` (integer > 0), `is_reasoner` (default `true` for `normal`, `false` otherwise), `has_vision_capability`, `trained_tool_calling`, `input_cost_per_1m` / `output_cost_per_1m` (optional decimals for telemetry), and `description`.
- **FR-2.4:** Assigning an LLM to an `agent` must enforce `llm.type === "normal"`. If `trained_tool_calling === false` and the agent has tools/MCPs assigned, the UI shall display a warning and the runtime shall use a prompt-based JSON tool-calling fallback parser.

### 4.3 Tools Engine & Watch Sync (`FR-3`)
- **FR-3.1 Directory Synchronization:** On server startup and via continuous file watching (`chokidar` / `fs.watch`) on a designated `/tools` directory, the backend shall scan tool modules and synchronize the `tools` table.
  - New or updated tool files are upserted (`name`, `description`, `require_approval`, `inputs_schema_json`, `file_path`, `is_active = 1`).
  - Removed tool files are marked `is_active = 0` (soft-deactivated) rather than deleted so historical `messages.tool` foreign keys remain intact.
- **FR-3.2 Tool Module Contract:** Every tool file must export an object conforming to:
  ```ts
  interface ToolDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
    name: string;                  // Unique tool identifier
    description: string;           // Shown to LLMs and users
    inputsSchema: TInput;          // Zod schema for runtime validation & JSON Schema export
    require_approval: boolean;     // Gates execution behind user confirmation
    pre?: (ctx: ToolContext, input: z.infer<TInput>) => Promise<void | Record<string, unknown>>;
    execu: (ctx: ToolContext, input: z.infer<TInput>) => Promise<unknown>;
    after?: (ctx: ToolContext, input: z.infer<TInput>, result: unknown) => Promise<unknown>;
  }
  ```
- **FR-3.3 Deterministic 8-Step Tool Execution Pipeline:** When an agent requests tool call `T` with arguments `A`:
  1. **Availability Check:** Verify `T` exists, `is_active = 1`, and is permitted for the requesting agent (via `agents_tools`, team workflow rules, or `agents_mcps`). If not, return a structured tool-error message instructing the agent not to invent tools and listing its exact permitted tools.
  2. **Input Validation:** Validate `A` against `T.inputsSchema` (`safeParse`). On failure, return formatted Zod validation errors and the expected JSON Schema to the agent so it can self-correct.
  3. **Input Parsing:** Use the Zod-parsed/coerced input object.
  4. **Human Approval Gate:** If `T.require_approval === true`, transition the session run to `awaiting_approval`, emit an SSE `approval_required` event with tool name + parsed inputs, and pause execution.
     - If approved by user: proceed to Step 5.
     - If rejected by user: abort execution and return either the user's custom rejection message or a default system message (`"Tool execution rejected by user."`) to the agent.
  5. **Pre-Hook:** Execute `await T.pre(ctx, parsedInput)` if defined.
  6. **Execution:** Execute `await T.execu(ctx, parsedInput)`.
  7. **Post-Hook:** Execute `await T.after(ctx, parsedInput, rawResult)` if defined (transforming/sanitizing the result).
  8. **Result Dispatch:** Persist a `tool` role message (linked to `tool_call_id` and `tools.id`), emit SSE `tool_result`, and return the serialized result to the agent.
- **FR-3.4 Pre-Made V1 Tools Catalog:**
  1. `delegate`: `{ agent: string, task: string, context?: string }` — delegates a task to a permitted contact or team subordinate; awaits result.
  2. `ask`: `{ agent: string, question: string }` — asks a question to a permitted contact or peer; awaits answer.
  3. `send_message`: `{ target: string | "all", visibility: "private" | "public", content: string }` — used in `Autonomous` teams for private peer messages, directed public messages, or broadcast-to-all messages.
  4. `bash`: `{ command: string, cwd?: string, timeout_ms?: number }` — executes shell commands within configured workspace sandbox (`require_approval = true` by default).
  5. `read_file`: `{ path: string, start_line?: number, end_line?: number }` — reads full or line-sliced file content within workspace root.
  6. `list`: `{ path: string, recursive?: boolean }` — lists files and folders in workspace path.
  7. `update_file`: `{ path: string, content: string, start_line?: number, end_line?: number }` — writes or replaces line ranges (`require_approval = true` by default).
  8. `find_in_file`: `{ path: string, query: string, is_regex?: boolean }` — searches term/regex with line numbers.
  9. `replace_in_file`: `{ path: string, find: string, replace: string, all?: boolean }` — find-and-replace (`require_approval = true` by default).
  10. `fetch_url`: `{ url: string, format?: "markdown" | "text" }` — HTTP GET with SSRF protection + readable text/Markdown extraction.
  11. `search_web`: `{ query: string, max_results?: number }` — queries configured provider from `settings` (`brave`, `tavily`, `serper`, `searxng`, or `duckduckgo` fallback).
  12. `create_subagent`: `{ name: string, description: string, directions: string, tool_names?: string[], llm_id?: number }` — spawns a session-scoped subagent (bounded by `max_subagent_depth` and restricted to a subset of the parent agent's tools to prevent privilege escalation).
  13. `add_memory`: `{ category?: string, tags?: string[], memo: string }` — creates a memory record.
  14. `search_memories`: `{ category?: string, tag?: string, keyword?: string, limit?: number }` — queries active (`deleted_at IS NULL`) memories.
  15. `update_memory`: `{ id: number, category?: string, tags?: string[], memo?: string }` — updates an active memory owned by the agent.
  16. `delete_memory`: `{ id: number }` — performs a **soft delete** (`deleted_at = CURRENT_TIMESTAMP`), never a physical `DELETE`.
  17. `remind_me`: `{ request: string }` — sends a memory query/store/update/delete instruction to the dedicated `memories_agent`, returning its response.
  *(Note: `knowledge_sql` and RAG tools are reserved for Version 2).*

### 4.4 Remote MCP Servers (`FR-4`)
- **FR-4.1:** MCP servers are **remote-only** (no local stdio child processes). Users register `mcps` with `name` (unique), `display_name`, `transport` (`"streamable_http" | "sse"`), `endpoint_url`, `auth_type` (`"none" | "bearer" | "api_key_header" | "custom_headers"`), `auth_config_json` (masked in UI), `is_enabled`, `cached_tools_json`, and `last_synced_at`.
- **FR-4.2:** A **"Sync / Discover Tools"** action connects to the remote MCP endpoint (`tools/list`) and caches discovered tool definitions and JSON schemas.
- **FR-4.3:** Permissions are granted per agent via `agents_mcps (agent, mcp, require_approval_override)` so only authorized agents receive an MCP's tools in their toolset. Remote MCP calls flow through the same validation, approval gate, and `messages` logging as local tools.

### 4.5 Skills Management (`FR-5`)
- **FR-5.1:** Users shall manage reusable `skills` created either **manually** in the SPA Markdown editor or **downloaded from the internet** via URL (raw Markdown/JSON skill manifest or Git raw URL).
- **FR-5.2:** Each skill stores `name` (unique), `description`, `source_type` (`"manual" | "url"`), `source_url` (nullable), `content` (Markdown instructions), `version`, `is_enabled`, and `last_fetched_at`. URL-sourced skills support a **"Refresh from URL"** action.
- **FR-5.3:** Agents are granted skills via `agents_skills (agent, skill)`, and permitted skills are injected into the agent's Handlebars system prompt.

### 4.6 Agents, Contacts & `memories_agent` (`FR-6`)
- **FR-6.1:** Agents store `name` (unique), `description`, `llm` (FK -> `llms.id` where `type = 'normal'`), `directions`, `output_type` (`"text" | "json"`), `output_schema` (JSON/template text), `output_directions`, `max_output` (nullable max tokens), `temperature` (default `0.6`), `is_system` (boolean, `true` for protected system agents), and `note`.
- **FR-6.2:** When `output_type = "json"` and `output_schema` is provided, the runtime validates the final agent response as valid JSON (attempting one automatic repair/retry prompt if malformed).
- **FR-6.3:** `agents_contacts` defines explicit directional permissions `(agent, contact, ask_or_delegate)` with `ask_or_delegate IN ('ask', 'delegate')` and `agent <> contact`.
- **FR-6.4 Dedicated `memories_agent`:** Seeded automatically on startup (`is_system = 1`, non-deletable). It holds **only** `add_memory`, `search_memories`, `update_memory`, and `delete_memory` (never `remind_me` or shell/file tools). Its LLM defaults to a configured normal LLM in `settings` (`memories_agent_llm_id`). When any agent invokes `remind_me`, the runtime invokes `memories_agent` in an isolated sub-context scoped to the calling agent's `memories`.

### 4.7 Multi-Agent Teams & Workflow Modes (`FR-7`)
Teams define `name` (unique), `description`, `type` (`"Sequential" | "Hierarchical" | "Autonomous"`), `leader_agent` (nullable FK -> `agents.id`), `max_turns` (default e.g. `20`), and `max_handoffs` (default e.g. `12`). Worker membership is stored in `teams_agents (team, agent, order_index)` with `agent <> team.leader_agent`.

1. **Sequential (`leader_agent` MUST be `NULL`):**
   - Workers execute in ascending `teams_agents.order_index` order: `User Request -> Agent 1 -> Agent 2 -> ... -> Agent N -> Final Answer`.
   - Each agent receives the initial request plus the preceding step's output. An agent may optionally return feedback/revision requests to the immediately preceding agent (`order_index - 1`) or pass forward to the next agent (`order_index + 1`).
   - Loop guard: Total backward handoffs cannot exceed `teams.max_handoffs`; upon reaching the cap, the flow forces forward completion to avoid infinite ping-pong loops.
2. **Hierarchical (`leader_agent` REQUIRED):**
   - Only `leader_agent` receives the user request and delivers the final answer to the user.
   - `leader_agent` may decompose the task into subtasks and delegate/ask any worker in `teams_agents` either **in parallel** (batch tool calls) or **sequentially** (evaluating one worker's output before dispatching the next).
   - **Strict Isolation:** Worker subagents have **zero visibility** into other workers in the team and no cross-worker contacts; each worker interacts exclusively with `leader_agent`.
3. **Autonomous (`leader_agent` MUST be `NULL`):**
   - All agents in `teams_agents` are aware of every teammate's `name` and `description`.
   - Agents collaborate dynamically using `ask`, `delegate`, and `send_message`, choosing any of three visibility channels:
     - **Private (`visibility = "private"`, `to_agent = X`):** Only the sender and recipient `X` receive this message in their LLM context.
     - **Directed Public (`visibility = "public_directed"`, `to_agent = X`):** Addressed to `X`, but readable by all agents in the team.
     - **Broadcast Public (`visibility = "public_broadcast"`, `to_agent = NULL`):** Broadcast to and readable by all agents in the team.
   - **Termination:** Execution ends when an agent emits a designated final/consensus output or when `max_turns` is reached (returning a structured summary of progress to the user).
4. **Contact Precedence Rule:** Explicit `agents_contacts` govern ad-hoc agent-to-agent interactions outside team-imposed restrictions; inside `Hierarchical`, worker isolation overrides `agents_contacts` between workers; inside `Autonomous`, teammates are implicitly reachable via `send_message`/`ask`/`delegate`.

### 4.8 Memories (`FR-8`)
- **FR-8.1:** `memories` stores `id`, `agent` (FK -> `agents.id`), `category`, `tags` (validated JSON array string, e.g. `["preference","db"]`), `memo`, `created_at`, `updated_at`, and `deleted_at` (nullable).
- **FR-8.2:** `search_memories` supports filtering by `category`, `tag` (matching inside JSON array), and `keyword` (`LIKE`/FTS across `memo` and `category`), strictly filtering `deleted_at IS NULL`.
- **FR-8.3:** Users can browse, create, edit, soft-delete, restore, and permanently purge memories in the UI.

### 4.9 Sessions, Real-Time Streaming Chat & Compaction (`FR-9`)
- **FR-9.1:** `sessions` link to `teams(id)` (`ON UPDATE CASCADE ON DELETE CASCADE`) with unique `title`, `compaction_threshold_pct` (default `80`), `status` (`"idle" | "running" | "awaiting_approval" | "error"`), `created_at`, and `updated_at`.
- **FR-9.2 Real-Time Streaming (SSE):** Submitting a user prompt opens/streams events over Server-Sent Events: `run_started`, `agent_started`, `token_delta`, `reasoning_delta`, `tool_call_requested`, `approval_required`, `tool_result`, `inter_agent_message` (labeled private/public), `compaction_started`, `compaction_completed`, `run_completed`, and `run_error`.
- **FR-9.3 Per-Agent History Filtering:** Context assembly for Agent `A` in Session `S` queries messages where `id > latest_compaction.up_to_message_id` AND (`to_agent IS NULL` [broadcast/user] OR `agent = A` OR `to_agent = A` OR `visibility IN ('public_directed', 'public_broadcast')`), ensuring private messages between other agents remain hidden from `A`.
- **FR-9.4 Manual & Automatic Compaction:**
  - **Auto-Trigger:** Before each LLM call, calculate current uncompacted token sum for the active agent/session. If `current_tokens >= (llm.context_size * compaction_threshold_pct / 100)`, automatically summarize messages up to the last completed turn into `compactions`, recording `up_to_message_id`, `tokens_before`, and `tokens_after`.
  - **Manual Trigger:** Users can click **"Compact History"** in the Chat header at any time.

### 4.10 Handlebars System Prompt Engine (`FR-10`)
- **FR-10.1:** Register custom Handlebars helpers: `eq`, `neq`, `json` (pretty-printed JSON), and `join`. Use triple-stash `{{{...}}}` for raw text/JSON schemas so quotes and braces are never HTML-escaped.
- **FR-10.2 Corrected Master System Prompt Template:**
  ```handlebars
  {{#if directions}}
  {{{directions}}}
  {{/if}}

  {{#if team}}
  ## Team Context
  You are part of team "{{{team.name}}}" (Workflow Mode: {{team.type}}).
  Your role: {{{team.role_instructions}}}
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
  Direct your question to the suitable coworker based on their expertise:
  {{#each ask_coworkers}}
  - {{{this.name}}}: {{{this.description}}}
  {{/each}}
  {{/if}}
  {{/if}}

  {{#if has_delegate_tool}}
  {{#if delegate_coworkers}}
  ## Coworkers You Can Delegate To
  Delegate subtasks to the suitable coworker based on their expertise:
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
  Your response MUST be valid JSON strictly matching this schema/template:
  ```json
  {{{output_schema}}}
  ```
  {{else}}
  Your response MUST strictly comply with the following template:
  {{{output_schema}}}
  {{/if}}
  {{/if}}
  ```
- **FR-10.3:** Recent uncompacted conversation turns are appended as structured provider messages (`user`, `assistant`, `tool`) after this compiled system prompt.

### 4.11 V1 Enhanced Capabilities (`FR-11`)
- **FR-11.1 Prompt Previewer & Dry-Run Debugger:** Within Agent and Team views, users can click **"Preview Compiled Prompt"** (optionally selecting a mock session/team mode) to inspect the exact rendered Handlebars system prompt, estimated token count, and resolved tool/skill/MCP/coworker JSON payloads before running live sessions.
- **FR-11.2 JSON Export & Import:** Users can export individual Agents or entire Teams (including referenced Skills, tool names, contacts, and team topology, while scrubbing provider `api_key` secrets) as portable JSON bundles and import them with conflict resolution (`rename` or `map to existing LLM/MCP`).
- **FR-11.3 Token & Cost Telemetry:** Every assistant/LLM message records `prompt_tokens`, `completion_tokens`, `total_tokens`, `latency_ms`, and `estimated_cost_usd` (computed from LLM pricing metadata). Session headers and a Telemetry summary panel display per-session and per-agent token/cost breakdowns.
- **FR-11.4 Application Settings:** Centralized `settings` UI/table for `search_web` provider (`brave`, `tavily`, `serper`, `searxng`, `duckduckgo`) & API key/URL, `workspace_root_path`, `memories_agent_llm_id`, `default_compaction_threshold_pct`, `max_subagent_depth`, and `default_page_size` (`10`).

### 4.12 React SPA Frontend Requirements (`FR-12`)
- **FR-12.1 Theme System:** Modern, responsive React SPA with **Dark Theme as default** and a persistent Header toggle between **Dark** and **Light** modes (`localStorage` + CSS variables/Tailwind classes).
- **FR-12.2 Paginated Search & Filter Lists:** Every entity list (`Providers`, `LLMs`, `Tools`, `MCPs`, `Skills`, `Agents`, `Teams`, `Memories`, `Sessions`) must support server-side pagination with **default page size = 10**, keyword search, and entity-relevant filters (e.g., `llm.type`, `team.type`, `memory.category`, `tool.is_active`).
- **FR-12.3 Clickable Relational Links:** Every foreign-key / relational field displayed in tables or detail views (e.g., an Agent's LLM, a Team's Leader Agent, a Session's Team, a Message's Agent or Tool) must render as an interactive link that navigates directly to that related record's detail/edit view.
- **FR-12.4 Searchable Filterable Relation Dropdowns:** During Create/Update forms, **every relational selector** (e.g., Provider for LLM, LLM for Agent, Contacts, Tools, MCPs, Skills, Team Workers, Session Team) must use a searchable/filterable combobox filtered dynamically by typed characters—users must **never** need to remember or type numeric IDs.
- **FR-12.5 Live Chat Workspace:** Displays agent-attributed streaming bubbles, collapsible tool-call execution cards, visual badges for `Private` vs. `Public` inter-agent messages, interactive inline `Approve` / `Reject (with optional custom feedback)` prompts for gated tools, token usage meter with Context % bar, and manual `Compact Now` button.

---

## 5. Database Schema Specification (SQLite + Knex)

All tables run in SQLite with `PRAGMA foreign_keys = ON;` and `PRAGMA journal_mode = WAL;`.

### 5.1 Core Tables
1. **`providers`**: `id` (PK), `provider_id` (TEXT UNIQUE NOT NULL), `display_name` (TEXT UNIQUE NOT NULL), `base_url` (TEXT NOT NULL), `api_key` (TEXT DEFAULT NULL), `compatible_with` (TEXT CHECK IN `('openai','anthropic','google','none')` NOT NULL), `is_local` (BOOLEAN DEFAULT 0), `is_mock` (BOOLEAN DEFAULT 0), `description` (TEXT), `created_at`, `updated_at`.
2. **`llms`**: `id` (PK), `provider` (INTEGER NOT NULL REFERENCES `providers(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `llm_id` (TEXT NOT NULL), `display_name` (TEXT UNIQUE NOT NULL), `type` (TEXT CHECK IN `('normal','embedder','reranker')` NOT NULL DEFAULT `'normal'`, INDEXED), `dimensions` (INTEGER DEFAULT NULL), `context_size` (INTEGER NOT NULL), `is_reasoner` (BOOLEAN DEFAULT 1), `has_vision_capability` (BOOLEAN DEFAULT 0), `trained_tool_calling` (BOOLEAN DEFAULT 1), `input_cost_per_1m` (REAL DEFAULT 0), `output_cost_per_1m` (REAL DEFAULT 0), `description` (TEXT).  
   *Constraint:* `CHECK ((type = 'embedder' AND dimensions IS NOT NULL AND dimensions > 0) OR (type <> 'embedder' AND dimensions IS NULL))`.
3. **`tools`**: `id` (PK), `name` (TEXT UNIQUE NOT NULL), `description` (TEXT NOT NULL), `source` (TEXT CHECK IN `('builtin','custom_file')` NOT NULL DEFAULT `'custom_file'`), `file_path` (TEXT), `require_approval` (BOOLEAN NOT NULL DEFAULT 0), `inputs_schema_json` (TEXT), `is_active` (BOOLEAN NOT NULL DEFAULT 1), `updated_at`.
4. **`mcps`**: `id` (PK), `name` (TEXT UNIQUE NOT NULL), `display_name` (TEXT UNIQUE NOT NULL), `transport` (TEXT CHECK IN `('streamable_http','sse')` NOT NULL), `endpoint_url` (TEXT NOT NULL), `auth_type` (TEXT CHECK IN `('none','bearer','api_key_header','custom_headers')` DEFAULT `'none'`), `auth_config_json` (TEXT), `cached_tools_json` (TEXT), `is_enabled` (BOOLEAN DEFAULT 1), `last_synced_at` (DATETIME), `description` (TEXT).
5. **`skills`**: `id` (PK), `name` (TEXT UNIQUE NOT NULL), `description` (TEXT), `source_type` (TEXT CHECK IN `('manual','url')` NOT NULL), `source_url` (TEXT), `content` (TEXT NOT NULL), `version` (TEXT DEFAULT `'1.0.0'`), `is_enabled` (BOOLEAN DEFAULT 1), `last_fetched_at` (DATETIME), `created_at`, `updated_at`.
6. **`agents`**: `id` (PK), `name` (TEXT UNIQUE NOT NULL), `description` (TEXT), `llm` (INTEGER NOT NULL REFERENCES `llms(id)` ON UPDATE CASCADE ON DELETE RESTRICT, INDEXED), `directions` (TEXT), `output_schema` (TEXT), `output_type` (TEXT CHECK IN `('text','json')` DEFAULT `'text'`), `output_directions` (TEXT), `max_output` (INTEGER), `temperature` (REAL DEFAULT 0.6), `is_system` (BOOLEAN DEFAULT 0), `note` (TEXT), `created_at`, `updated_at`.
7. **Agent Join Tables**:
   - `agents_tools`: `agent` (FK `agents.id` CASCADE), `tool` (FK `tools.id` CASCADE), PK `(agent, tool)`.
   - `agents_mcps`: `agent` (FK `agents.id` CASCADE), `mcp` (FK `mcps.id` CASCADE), `require_approval_override` (BOOLEAN DEFAULT NULL), PK `(agent, mcp)`.
   - `agents_skills`: `agent` (FK `agents.id` CASCADE), `skill` (FK `skills.id` CASCADE), PK `(agent, skill)`.
   - `agents_contacts`: `agent` (FK `agents.id` CASCADE), `contact` (FK `agents.id` CASCADE), `ask_or_delegate` (TEXT CHECK IN `('ask','delegate')` NOT NULL), PK `(agent, contact, ask_or_delegate)`, `CHECK (agent <> contact)`.
8. **`teams` & `teams_agents`**:
   - `teams`: `id` (PK), `name` (TEXT UNIQUE NOT NULL), `description` (TEXT), `type` (TEXT CHECK IN `('Sequential','Hierarchical','Autonomous')` NOT NULL), `leader_agent` (INTEGER DEFAULT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE RESTRICT), `max_turns` (INTEGER DEFAULT 20), `max_handoffs` (INTEGER DEFAULT 12), `created_at`, `updated_at`.  
     *Constraint:* `CHECK ((type = 'Hierarchical' AND leader_agent IS NOT NULL) OR (type <> 'Hierarchical' AND leader_agent IS NULL))`.
   - `teams_agents`: `team` (INTEGER NOT NULL REFERENCES `teams(id)` ON UPDATE CASCADE ON DELETE CASCADE), `agent` (INTEGER NOT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE CASCADE), `order_index` (INTEGER NOT NULL DEFAULT 0), PK `(team, agent)`.  
     *SQLite Trigger:* Reject insert/update if `NEW.agent = (SELECT leader_agent FROM teams WHERE id = NEW.team)`.
9. **`memories`**: `id` (PK), `agent` (INTEGER NOT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `category` (TEXT DEFAULT NULL, INDEXED), `tags` (TEXT DEFAULT `'[]'`), `memo` (TEXT NOT NULL), `created_at` (DATETIME), `updated_at` (DATETIME), `deleted_at` (DATETIME DEFAULT NULL, INDEXED).
10. **`sessions`**: `id` (PK), `title` (TEXT UNIQUE NOT NULL), `team` (INTEGER NOT NULL REFERENCES `teams(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `status` (TEXT CHECK IN `('idle','running','awaiting_approval','error')` DEFAULT `'idle'`), `compaction_threshold_pct` (INTEGER DEFAULT 80), `created_at`, `updated_at`.
11. **`messages`**: `id` (PK), `session` (INTEGER NOT NULL REFERENCES `sessions(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `role` (TEXT CHECK IN `('system','user','assistant','tool')` NOT NULL), `agent` (INTEGER DEFAULT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `to_agent` (INTEGER DEFAULT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `tool` (INTEGER DEFAULT NULL REFERENCES `tools(id)` ON UPDATE CASCADE ON DELETE CASCADE), `tool_call_id` (TEXT DEFAULT NULL), `tool_args_json` (TEXT DEFAULT NULL), `visibility` (TEXT CHECK IN `('user_facing','public_broadcast','public_directed','private','internal_tool')` DEFAULT `'user_facing'`), `status` (TEXT CHECK IN `('streaming','completed','pending_approval','rejected','error')` DEFAULT `'completed'`), `content` (TEXT NOT NULL), `prompt_tokens` (INTEGER DEFAULT 0), `completion_tokens` (INTEGER DEFAULT 0), `token_count` (INTEGER DEFAULT 0), `estimated_cost_usd` (REAL DEFAULT 0), `latency_ms` (INTEGER DEFAULT 0), `created_at` (DATETIME).
12. **`compactions`**: `id` (PK), `session` (INTEGER NOT NULL REFERENCES `sessions(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `agent` (INTEGER DEFAULT NULL REFERENCES `agents(id)` ON UPDATE CASCADE ON DELETE CASCADE, INDEXED), `up_to_message_id` (INTEGER NOT NULL REFERENCES `messages(id)` ON DELETE CASCADE), `history` (TEXT NOT NULL), `tokens_before` (INTEGER), `tokens_after` (INTEGER), `created_at` (DATETIME).
13. **`settings`**: `key` (TEXT PK), `value_json` (TEXT NOT NULL), `updated_at` (DATETIME).

---

## 6. REST & SSE API Specification

### 6.1 Standard Conventions
- **Pagination & Search Query Params** (on all `GET /api/<resource>` list endpoints): `?page=1&pageSize=10&search=<term>&sortBy=<col>&sortDir=asc|desc` plus resource-specific filters (`?type=embedder`, `?is_active=true`, `?category=...`).
- **Standard List Envelope:** `{ data: T[], pagination: { page: number, pageSize: number, total: number, totalPages: number } }`.
- **Standard Error Format:** `{ error: { code: string, message: string, details?: unknown } }`.

### 6.2 Endpoint Groups
- `CRUD` routes for: `/api/providers`, `/api/llms`, `/api/mcps`, `/api/skills`, `/api/agents`, `/api/teams`, `/api/memories`, `/api/sessions`.
- **Specialized Endpoints:**
  - `POST /api/providers/:id/test` — verifies connectivity/auth.
  - `GET /api/tools` & `POST /api/tools/sync` — lists watched tools and triggers manual resync.
  - `POST /api/mcps/:id/sync` — discovers remote MCP tools.
  - `POST /api/skills/import-url` & `POST /api/skills/:id/refresh` — downloads/refreshes remote Markdown skills.
  - `POST /api/agents/:id/preview-prompt` — renders Handlebars system prompt & token estimate (dry-run debugger).
  - `GET /api/agents/:id/export`, `POST /api/agents/import`, `GET /api/teams/:id/export`, `POST /api/teams/import` — portable JSON config export/import.
  - `POST /api/memories/:id/restore` & `DELETE /api/memories/:id/purge` — soft-delete recovery.
  - `GET /api/sessions/:id/messages` & `GET /api/sessions/:id/telemetry` — paginated messages and token/cost aggregation.
  - `POST /api/sessions/:id/messages` (accepts prompt, initiates run) + `GET /api/sessions/:id/stream` (SSE live event stream).
  - `POST /api/sessions/:id/approvals/:messageId` — `{ approved: boolean, feedback?: string }` resumes paused `require_approval` tool call.
  - `POST /api/sessions/:id/compact` — manually triggers context compaction.
  - `GET /api/settings` & `PUT /api/settings` — updates web search config, workspace root, `memories_agent` LLM, and guardrails.

---

## 7. Non-Functional Requirements

- **NFR-1 Security & Sandboxing:**
  - Filesystem tools (`read_file`, `list`, `update_file`, `find_in_file`, `replace_in_file`) and `bash` must canonicalize paths (`path.resolve`) and reject traversal outside `settings.workspace_root_path`.
  - `bash` enforces configurable timeout (default 30s) and stdout/stderr byte caps.
  - `fetch_url` blocks loopback (`127.0.0.1`, `::1`), link-local (`169.254.0.0/16`), and RFC1918 private networks by default to prevent SSRF.
  - API keys and MCP auth secrets must never be returned in plaintext in `GET` responses (return masked indicators like `sk-...abcd`).
- **NFR-2 Concurrency & Reliability:** SQLite runs in WAL mode with foreign keys enabled; streaming runs track active `AbortController` instances so users can cancel runaway runs cleanly.
- **NFR-3 Observability & Auditability:** Every tool invocation, approval decision, compaction checkpoint, and inter-agent message is persisted in SQLite for deterministic replay and debugging.

---

## 8. Version 2 (V2) Roadmap — Knowledge Base & Agentic Hybrid RAG

Version 2 extends `ai-teams` with local document storage, `sqlite-vec` vector indexing, FTS5 lexical search, and agentic retrieval tools.

### 8.1 V2 Database Tables
- `kb_categories`: `id`, `name` (unique), `parent_id` (self-FK for hierarchy), `description`.
- `kb_tags`: `id`, `name` (unique).
- `kb_contents`: `id`, `title`, `category_id` (FK `kb_categories.id`), `source_type` (`'markdown' | 'pdf' | 'text' | 'html'`), `raw_text`, `file_path` (if uploaded), `checksum`, `status` (`'pending' | 'indexed' | 'reindexing' | 'error'`), `created_at`, `updated_at`.
- `kb_content_tags`: composite PK `(content_id, tag_id)`.
- `kb_medias`: `id`, `content_id` (FK `kb_contents.id` CASCADE), `original_filename`, `mime_type`, `storage_path`, `size_bytes`, `created_at`.
- `kb_chunks`: `id`, `content_id` (FK `kb_contents.id` CASCADE), `chunk_index`, `chunk_text`, `token_count`, `metadata_json`.
- `kb_chunks_fts` (SQLite FTS5 virtual table synced with `kb_chunks.chunk_text`).
- `kb_chunks_vec` (`sqlite-vec` `vec0` virtual table keyed by `chunk_id` with `float[D]`, where `D` equals the active `embedder` LLM's `dimensions`).

### 8.2 Ingestion, Hybrid Retrieval & Re-Indexing
1. **Ingestion:** Accepts Markdown, PDF (text extraction), Plain Text, and HTML (sanitized text/Markdown extraction), splits documents into overlapping token-bounded chunks, generates embeddings via the active `llms (type = 'embedder')`, and inserts into `kb_chunks`, `kb_chunks_fts`, and `kb_chunks_vec`.
2. **Agentic Hybrid RAG:** Executes parallel `sqlite-vec` semantic search + FTS5 BM25 keyword search, merges scores via Reciprocal Rank Fusion (RRF), and optionally passes top candidates through the configured `llms (type = 'reranker')`.
3. **Embedder / Dimension Change & Re-Indexing:** When the user switches the active `embedder` LLM or modifies `dimensions` in `settings`:
   - The backend drops and recreates `kb_chunks_vec` with the new `float[new_dimensions]` schema inside a controlled background job.
   - Marks all `kb_contents` as `reindexing`, re-embeds all `kb_chunks` in batches with progress events exposed to the UI, and restores status to `indexed`.
4. **V2 Tools:** Adds `knowledge_sql` (read/manage KB metadata and structured queries safely) and `knowledge_search` (agentic hybrid RAG query across categories/tags/content).
