# `ai-teams` User Manual

Welcome to **ai-teams**, a modular multi-agent AI orchestration workbench. This guide explains how to configure models, equip agents with tools, remote MCPs, and skills, assemble teams, and run real-time streaming chat sessions.

---

## 1. Quick Start

1. **Explore the Starter Setup:** On first launch, `ai-teams` automatically seeds:
   - A built-in **Fake Mock Provider** (`Fake Reasoner Pro`) so you can test workflows immediately without API credits.
   - A **Google Gemini** provider (`Gemini 4 Hydrogen`) that uses your server-side `GEMINI_API_KEY`.
   - The protected **`memories_agent`** system agent for persistent agent memory.
   - A sample **Research & Synthesis Pipeline** sequential team and an initial **Welcome Exploration Session**.
2. **Run a Live Session:** Open **Sessions & Chat** in the sidebar, select the starter session, and send a prompt (for example, `"List files in the workspace"` or `"Summarize our architecture goals"`).

---

## 2. Managing Providers & Unified LLMs

### 2.1 LLM Providers
Navigate to **Providers** to register cloud (`OpenAI`, `Anthropic`, `Google`), local (`Ollama`, `LM Studio`, `llama.cpp`), or mock endpoints:
- **Base URL:** Multiple providers can share the same base URL (for example, separate API keys or mock profiles).
- **Compatibility Mode:** Choose `openai`, `anthropic`, `google`, or `none` (mock).
- **Test Connection:** Click **Test** on any provider row to verify endpoint connectivity. API keys remain masked (`sk-••••1234`) after saving.

### 2.2 Unified LLMs
Navigate to **LLMs** to register models under a provider using the searchable provider dropdown:
- **`normal`:** Standard chat, reasoning, and tool-calling LLMs assigned to Agents.
- **`embedder`:** Vector embedding models. Selecting `embedder` requires entering a positive **`dimensions`** integer (e.g., `768`, `1536`) used for vector indexing in Version 2 Knowledge Base RAG.
- **`reranker`:** Cross-encoder relevance scoring models for Version 2 hybrid search.
- **Capabilities & Pricing:** Configure `context_size` (used for auto-compaction percentage calculations), `is_reasoner`, `has_vision_capability`, `trained_tool_calling`, and optional per-1M token costs for session telemetry.

---

## 3. Tools, Remote MCPs & Skills

### 3.1 Watched Local Tools
Navigate to **Tools** to inspect all built-in and custom tools synced from the `/tools` directory:
- Any `.ts` or `.js` file added to `/tools` is automatically detected and synced into the database.
- Tools marked **Requires Approval** (`bash`, `update_file`, `replace_in_file`) pause execution during live chat until you explicitly approve or reject them.

### 3.2 Remote MCP Servers
Navigate to **Remote MCPs** to register external MCP servers (`Streamable HTTP` or `SSE`):
- Configure authentication (`None`, `Bearer Token`, `API Key Header`, or `Custom Headers`).
- Click **Sync Tools** to discover and cache available remote tools, then permit specific MCPs per Agent.

### 3.3 Skills
Navigate to **Skills** to create reusable Markdown instruction modules:
- Create skills manually in the built-in editor, or click **Import from URL** to download a Markdown skill from the internet.
- URL-sourced skills can be updated anytime via **Refresh**.

---

## 4. Agents, Contacts & Prompt Debugger

Navigate to **Agents** to build specialized AI workers:
- **LLM Selection:** Filterable dropdown restricted automatically to `normal` LLMs.
- **System Directions & Output Rules:** Define role instructions, output format (`text` or `json`), and JSON template/schema.
- **Permissions:** Assign Local Tools, Remote MCPs, Skills, and explicit **`ask` / `delegate` Contacts**.
- **Preview Prompt (Dry-Run Debugger):** Click **Preview Prompt** on any agent to inspect the compiled Handlebars system prompt and estimated token count before running a session.
- **Export / Import:** Export any agent as a portable JSON bundle (secrets stripped) or import shared agent configs.

---

## 5. Multi-Agent Teams

Navigate to **Teams** to orchestrate agents under one of three workflow modes:

1. **Sequential:** No leader agent. Workers run in the exact order configured (`Order 0 -> 1 -> 2...`). Workers can pass results forward or request revisions from the preceding agent (bounded by `max_handoffs`).
2. **Hierarchical:** Requires a **`leader_agent`** (automatically excluded from the worker roster). Only the leader receives the user prompt and delivers the final answer. Workers operate in strict isolation and report exclusively to the leader.
3. **Autonomous:** No leader agent. Every teammate knows all peers and can collaborate dynamically via `ask`, `delegate`, and `send_message` using **Private** (recipient only) or **Public** (team-wide) channels, bounded by `max_turns`.

---

## 6. Live Chat, Approvals, Compaction & Telemetry

In **Sessions & Chat**:
- **Streaming Responses:** Watch tokens, reasoning traces, tool invocations, and inter-agent messages (`Private` vs `Public`) arrive in real time.
- **Human-in-the-Loop Tool Approval:** When a gated tool runs, an inline approval card displays the tool name and parsed JSON arguments. Click **Approve** to execute or **Reject** (with optional feedback returned to the agent).
- **Context Compaction:** The header meter tracks uncompacted context usage (`%`). Compaction triggers automatically at the configured threshold (default `80%`) or manually via **Compact Now**.
- **Telemetry:** Inspect prompt tokens, completion tokens, latency, and estimated USD cost per session and per agent.

---

## 7. Memories & Settings

- **Memories:** Browse, create, edit, soft-delete, restore, or permanently purge agent memories. Agents interact with memories directly or via `remind_me` (which delegates to the isolated `memories_agent`).
- **Settings:** Configure the workspace sandbox path, `search_web` provider (`DuckDuckGo`, `Brave`, `Tavily`, `Serper`, `SearXNG`), default `memories_agent` LLM, and compaction/depth guardrails.
- **Theme Toggle:** Toggle between **Dark Mode** (default) and **Light Mode** from the navigation sidebar.
