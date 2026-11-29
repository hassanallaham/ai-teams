# `ai-teams` REST & SSE API Reference

All list endpoints support `?page=1&pageSize=10&search=<query>` and return:
```json
{
  "data": [],
  "pagination": { "page": 1, "pageSize": 10, "total": 0, "totalPages": 1 }
}
```

---

## Endpoints

### Providers & Unified LLMs
- `GET /api/providers` | `GET /api/providers/:id` | `POST /api/providers` | `PUT /api/providers/:id` | `DELETE /api/providers/:id`
- `POST /api/providers/:id/test` — Test connectivity/auth.
- `GET /api/llms?type=normal|embedder|reranker` | `GET /api/llms/:id` | `POST /api/llms` | `PUT /api/llms/:id` | `DELETE /api/llms/:id`

### Tools, Remote MCPs & Skills
- `GET /api/tools` | `POST /api/tools/sync`
- `GET /api/mcps` | `GET /api/mcps/:id` | `POST /api/mcps` | `PUT /api/mcps/:id` | `DELETE /api/mcps/:id` | `POST /api/mcps/:id/sync`
- `GET /api/skills` | `GET /api/skills/:id` | `POST /api/skills` | `PUT /api/skills/:id` | `DELETE /api/skills/:id`
- `POST /api/skills/import-url` | `POST /api/skills/:id/refresh`

### Agents & Teams
- `GET /api/agents` | `GET /api/agents/:id` | `POST /api/agents` | `PUT /api/agents/:id` | `DELETE /api/agents/:id`
- `POST /api/agents/:id/preview-prompt` — Render Handlebars system prompt & token estimate.
- `GET /api/agents/:id/export` | `POST /api/agents/import`
- `GET /api/teams` | `GET /api/teams/:id` | `POST /api/teams` | `PUT /api/teams/:id` | `DELETE /api/teams/:id`
- `GET /api/teams/:id/export` | `POST /api/teams/import`

### Memories, Sessions, SSE & Settings
- `GET /api/memories?include_deleted=false` | `POST /api/memories` | `PUT /api/memories/:id`
- `DELETE /api/memories/:id` (soft delete) | `POST /api/memories/:id/restore` | `DELETE /api/memories/:id/purge`
- `GET /api/sessions` | `GET /api/sessions/:id` | `POST /api/sessions` | `PUT /api/sessions/:id` | `DELETE /api/sessions/:id`
- `GET /api/sessions/:id/messages`
- `GET /api/sessions/:id/stream` (SSE events: `run_started`, `agent_started`, `token_delta`, `reasoning_delta`, `tool_call_requested`, `approval_required`, `tool_result`, `inter_agent_message`, `compaction_started`, `compaction_completed`, `agent_completed`, `run_completed`, `run_error`)
- `POST /api/sessions/:id/messages` — `{ content: string }`
- `POST /api/sessions/:id/approvals/:messageId` — `{ approved: boolean, feedback?: string }`
- `POST /api/sessions/:id/compact` | `POST /api/sessions/:id/abort` | `GET /api/sessions/:id/telemetry`
- `GET /api/settings` | `PUT /api/settings`
- `GET /api/docs` | `GET /api/docs/:filename`
