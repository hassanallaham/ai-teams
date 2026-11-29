import { z } from 'zod';
import { MessageVisibility } from '../../shared/types';

/**
 * Runtime context passed to every tool's pre / execu / after lifecycle functions.
 */
export interface ToolContext {
  sessionId: number;
  agentId: number;
  agentName: string;
  teamId: number;
  teamType: 'Sequential' | 'Hierarchical' | 'Autonomous';
  workspaceRoot: string;
  subagentDepth: number;
  /** Invokes another agent via ask or delegate */
  invokeContact?: (params: {
    targetAgentName: string;
    mode: 'ask' | 'delegate';
    prompt: string;
  }) => Promise<string>;
  /** Sends a team message in Autonomous mode */
  sendTeamMessage?: (params: {
    target: string;
    visibility: Extract<MessageVisibility, 'private' | 'public_directed' | 'public_broadcast'>;
    content: string;
  }) => Promise<string>;
  /** Spawns an ephemeral session-scoped subagent */
  createSubagent?: (params: {
    name: string;
    description: string;
    directions: string;
    tool_names?: string[];
    llm_id?: number;
  }) => Promise<Record<string, unknown>>;
  /** Delegates a memory instruction to the isolated memories_agent */
  invokeMemoriesAgent?: (request: string) => Promise<string>;
}

/**
 * Standard contract exported by every file in /tools/*.ts.
 */
export interface ToolDefinition<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  inputsSchema: TInput;
  require_approval: boolean;
  pre?: (ctx: ToolContext, input: z.infer<TInput>) => Promise<void | Record<string, unknown>>;
  execu: (ctx: ToolContext, input: z.infer<TInput>) => Promise<unknown>;
  after?: (ctx: ToolContext, input: z.infer<TInput>, result: unknown) => Promise<unknown>;
}
