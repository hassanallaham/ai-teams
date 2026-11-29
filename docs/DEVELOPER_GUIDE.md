# `ai-teams` Developer Guide

This document describes the internal architecture, database design, custom tool authoring contract, Handlebars prompt engine, and SSE orchestration protocol for `ai-teams`.

---

## 1. Architecture Overview

- **Backend:** Express + TypeScript (`tsx server.ts`), Knex query builder, `better-sqlite3` (WAL mode + `PRAGMA foreign_keys = ON`), `sqlite-vec` extension loaded on pool init for V2 vector readiness.
- **Frontend:** React 19 SPA with Tailwind CSS v4 (`@custom-variant dark`), React Router, and modular reusable UI primitives (`DataTable`, `RelationSelect`, `RelationLink`).
- **Watcher:** `chokidar` monitors `/tools/*.ts|js|mjs` and synchronizes metadata into SQLite `tools` without deleting historical rows when files are removed (`is_active = 0`).

---

## 2. Authoring Custom Tools (`/tools/*.ts`)

Drop any `.ts` or `.js` file into `/tools` exporting a default object conforming to `ToolDefinition`:

```ts
import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';

const schema = z.object({
  text: z.string().min(1),
});

const myTool: ToolDefinition<typeof schema> = {
  name: 'echo_upper',
  description: 'Converts input text to uppercase.',
  inputsSchema: schema,
  require_approval: false,
  async pre(ctx, input) {
    // Optional validation/setup hook before execu
  },
  async execu(ctx, input) {
    return { upper: input.text.toUpperCase(), agent: ctx.agentName };
  },
  async after(ctx, input, result) {
    // Optional post-processing hook
    return result;
  },
};

export default myTool;
```

### 8-Step Tool Execution Pipeline
1. Verify tool exists, `is_active = 1`, and is permitted for the calling agent.
2. Validate raw JSON arguments via `inputsSchema.safeParse()`.
3. Extract coerced/parsed inputs.
4. If `require_approval = true`, pause session run (`awaiting_approval`) and emit SSE `approval_required`; resume on `POST /api/sessions/:id/approvals/:messageId`.
5. Run `pre()` if defined.
6. Run `execu()`.
7. Run `after()` if defined.
8. Persist `tool` message and return serialized result to the agent.

---

## 3. Handlebars Prompt Engine

Defined in `src/server/services/promptBuilder.ts` with custom helpers `eq`, `neq`, `json`, and `join`.
All raw text and JSON schema blocks use triple-stash (`{{{...}}}`) to prevent HTML-entity escaping of quotes and braces.

Context variables injected:
- `directions` (string)
- `team` (`{ id, name, type, role_instructions }`)
- `compacted_history` (latest `compactions.history`)
- `skills` (`[{ id, name, content }]`)
- `has_ask_tool` / `ask_coworkers`
- `has_delegate_tool` / `delegate_coworkers`
- `tools` (`[{ name, description, schema_signature }]`)
- `output_directions`, `output_schema`, `output_type`

---

## 4. Testing with the Built-In Fake Provider

The seeded `Fake Mock Provider` (`is_mock = true`) deterministically simulates streaming tokens, reasoning deltas, structured JSON responses, and tool calls (`"list files"`, `"bash"`, `"remind"` prompts) so you can verify approvals, sequential/hierarchical/autonomous routing, and compaction offline.
