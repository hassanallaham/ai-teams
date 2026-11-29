import { beforeAll, describe, expect, it } from 'vitest';
import {
  compactSessionHistory,
  computeSessionTelemetry,
  resolveToolApproval,
  runTeamSession,
} from '../src/server/services/orchestrator';
import { db, ensureTestDbReady } from './helpers/testApp';

describe('Multi-Agent Orchestrator & Session Lifecycle', () => {
  beforeAll(async () => {
    await ensureTestDbReady();
  });

  it('executes Sequential workflow with list tool and telemetry tracking', async () => {
    const team = await db('teams').where({ type: 'Sequential' }).first();
    const [sid] = await db('sessions').insert({ team: team.id, title: 'Seq Test', status: 'idle' });

    try {
      await runTeamSession(sid, 'Please list files in workspace');
      const session = await db('sessions').where({ id: sid }).first();
      expect(session.status).toBe('idle');

      const messages = await db('messages').where({ session: sid }).orderBy('id', 'asc');
      expect(messages.some((m) => m.role === 'tool' && m.status === 'completed')).toBe(true);
      expect(messages.some((m) => m.role === 'assistant' && m.visibility === 'user_facing')).toBe(true);

      const telemetry = await computeSessionTelemetry(sid);
      expect(telemetry.total_tokens).toBeGreaterThan(0);
      expect(telemetry.by_agent.length).toBeGreaterThanOrEqual(2);
    } finally {
      await db('messages').where({ session: sid }).del();
      await db('compactions').where({ session: sid }).del();
      await db('sessions').where({ id: sid }).del();
    }
  });

  it('executes remind_me via isolated memories_agent and persists memory', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const team = await db('teams').where({ type: 'Sequential' }).first();
    const [sid] = await db('sessions').insert({ team: team.id, title: 'Remind Test', status: 'idle' });

    try {
      await runTeamSession(sid, 'Please remind me to save preference: always run vitest');
      const saved = await db('memories')
        .where({ agent: analyst.id })
        .whereNull('deleted_at')
        .where('memo', 'like', '%always run vitest%')
        .first();
      expect(saved).toBeTruthy();
      await db('memories').where({ id: saved.id }).del();
    } finally {
      await db('messages').where({ session: sid }).del();
      await db('compactions').where({ session: sid }).del();
      await db('sessions').where({ id: sid }).del();
    }
  });

  it('supports human approval pause & rejection during live bash tool execution', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const bashTool = await db('tools').where({ name: 'bash' }).first();
    await db('agents_tools').insert({ agent: analyst.id, tool: bashTool.id }).onConflict(['agent', 'tool']).ignore();

    const team = await db('teams').where({ type: 'Sequential' }).first();
    const [sid] = await db('sessions').insert({ team: team.id, title: 'Approval Live Test', status: 'idle' });

    try {
      const runPromise = runTeamSession(sid, 'Please run command via bash');
      // Wait for pending_approval message to appear
      let pendingMsg: { id: number } | undefined;
      for (let i = 0; i < 40; i++) {
        pendingMsg = await db('messages').where({ session: sid, status: 'pending_approval' }).first();
        if (pendingMsg) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(pendingMsg).toBeTruthy();

      const resolved = resolveToolApproval(sid, pendingMsg!.id, false, 'Blocked by policy');
      expect(resolved).toBe(true);

      await runPromise;
      const updatedToolMsg = await db('messages').where({ id: pendingMsg!.id }).first();
      expect(updatedToolMsg.status).toBe('rejected');
      expect(updatedToolMsg.content).toContain('Blocked by policy');
    } finally {
      await db('agents_tools').where({ agent: analyst.id, tool: bashTool.id }).del();
      await db('messages').where({ session: sid }).del();
      await db('compactions').where({ session: sid }).del();
      await db('sessions').where({ id: sid }).del();
    }
  });

  it('executes Hierarchical and Autonomous teams and compacts conversation history', async () => {
    const analyst = await db('agents').where({ name: 'Research Analyst' }).first();
    const writer = await db('agents').where({ name: 'Technical Writer' }).first();

    const [hierId] = await db('teams').insert({
      name: 'Vitest Hier Team',
      type: 'Hierarchical',
      leader_agent: analyst.id,
    });
    await db('teams_agents').insert({ team: hierId, agent: writer.id, order_index: 0 });
    const [hierSid] = await db('sessions').insert({ team: hierId, title: 'Hier Test', status: 'idle' });

    const [autoId] = await db('teams').insert({
      name: 'Vitest Auto Team',
      type: 'Autonomous',
      leader_agent: null,
    });
    await db('teams_agents').insert([
      { team: autoId, agent: analyst.id, order_index: 0 },
      { team: autoId, agent: writer.id, order_index: 1 },
    ]);
    const [autoSid] = await db('sessions').insert({ team: autoId, title: 'Auto Test', status: 'idle' });

    try {
      await runTeamSession(hierSid, 'Coordinate concise status report');
      expect((await db('sessions').where({ id: hierSid }).first()).status).toBe('idle');

      await runTeamSession(autoSid, 'Collaborate on architecture summary');
      expect((await db('sessions').where({ id: autoSid }).first()).status).toBe('idle');

      const compacted = await compactSessionHistory(autoSid);
      expect(compacted.compacted).toBe(true);
      expect(compacted.compaction_id).toBeGreaterThan(0);

      const telemetry = await computeSessionTelemetry(autoSid);
      expect(telemetry.compaction_count).toBe(1);
    } finally {
      for (const sid of [hierSid, autoSid]) {
        await db('messages').where({ session: sid }).del();
        await db('compactions').where({ session: sid }).del();
        await db('sessions').where({ id: sid }).del();
      }
      for (const tid of [hierId, autoId]) {
        await db('teams_agents').where({ team: tid }).del();
        await db('teams').where({ id: tid }).del();
      }
    }
  });
});
