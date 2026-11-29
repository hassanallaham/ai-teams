import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Minimize2,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  MessageRecord,
  PaginatedResponse,
  SessionRecord,
  SessionTelemetry,
  TeamRecord,
} from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ModalDrawer } from '../components/ui/ModalDrawer';
import { RelationLink } from '../components/ui/RelationLink';
import { RelationOption, RelationSelect } from '../components/ui/RelationSelect';

interface PendingApprovalItem {
  message_id: number;
  agent_name: string;
  tool_name: string;
  arguments: Record<string, unknown>;
}

export function SessionsChatPage() {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);

  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [streamingAgent, setStreamingAgent] = useState<string | null>(null);
  const [streamingReasoning, setStreamingReasoning] = useState('');
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalItem | null>(null);
  const [rejectFeedback, setRejectFeedback] = useState('');
  const [isRunning, setIsRunning] = useState(false);

  const [telemetry, setTelemetry] = useState<SessionTelemetry | null>(null);
  const [telemetryOpen, setTelemetryOpen] = useState(false);

  const [promptInput, setPromptInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // Create session modal
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTeamId, setNewTeamId] = useState<number | null>(null);
  const [newThreshold, setNewThreshold] = useState(80);
  const [teamOptions, setTeamOptions] = useState<RelationOption[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const loadSessions = useCallback(async () => {
    const qs = buildQueryString({ page, pageSize: 10, search });
    const res = await apiRequest<PaginatedResponse<SessionRecord>>(`/api/sessions${qs}`);
    setSessions(res.data);
    setPagination(res.pagination);
    if (!activeSession && res.data.length > 0) {
      setActiveSession(res.data[0]);
    }
  }, [page, search, activeSession]);

  const loadMessagesAndTelemetry = useCallback(async (sessionId: number) => {
    const [msgRes, telRes] = await Promise.all([
      apiRequest<{ data: MessageRecord[] }>(`/api/sessions/${sessionId}/messages`),
      apiRequest<SessionTelemetry>(`/api/sessions/${sessionId}/telemetry`),
    ]);
    setMessages(msgRes.data);
    setTelemetry(telRes);
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    apiRequest<PaginatedResponse<TeamRecord>>('/api/teams?pageSize=100')
      .then((res) =>
        setTeamOptions(res.data.map((t) => ({ id: t.id, label: t.name, subtitle: `${t.type} · ${t.workers?.length || 0} workers` })))
      )
      .catch(() => undefined);
  }, []);

  // Connect SSE stream whenever activeSession changes
  useEffect(() => {
    if (!activeSession) return;
    const sid = activeSession.id;
    void loadMessagesAndTelemetry(sid);
    setPendingApproval(null);
    setStreamingText('');
    setStreamingReasoning('');
    setStreamingAgent(null);
    setIsRunning(activeSession.status === 'running' || activeSession.status === 'awaiting_approval');

    const es = new EventSource(`/api/sessions/${sid}/stream`);

    es.addEventListener('run_started', () => {
      setIsRunning(true);
      setErrorMsg(null);
      setStatusBanner(null);
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('agent_started', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { agent_name: string };
      setStreamingAgent(payload.agent_name);
      setStreamingText('');
      setStreamingReasoning('');
    });

    es.addEventListener('token_delta', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { delta: string };
      setStreamingText((prev) => prev + payload.delta);
    });

    es.addEventListener('reasoning_delta', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { delta: string };
      setStreamingReasoning((prev) => prev + payload.delta);
    });

    es.addEventListener('tool_call_requested', () => {
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('approval_required', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as PendingApprovalItem;
      setPendingApproval(payload);
      setRejectFeedback('');
    });

    es.addEventListener('tool_result', () => {
      setPendingApproval(null);
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('inter_agent_message', () => {
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('compaction_started', () => {
      setStatusBanner('Compacting older conversation context...');
    });

    es.addEventListener('compaction_completed', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { tokens_before: number; tokens_after: number };
      setStatusBanner(
        `Context compacted (${payload.tokens_before.toLocaleString()} → ${payload.tokens_after.toLocaleString()} tokens).`
      );
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('agent_completed', () => {
      setStreamingText('');
      setStreamingReasoning('');
      setStreamingAgent(null);
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('run_completed', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { telemetry?: SessionTelemetry };
      setIsRunning(false);
      setStreamingText('');
      setStreamingReasoning('');
      setStreamingAgent(null);
      setPendingApproval(null);
      if (payload.telemetry) setTelemetry(payload.telemetry);
      void loadMessagesAndTelemetry(sid);
    });

    es.addEventListener('run_error', (e) => {
      const payload = JSON.parse((e as MessageEvent).data) as { error: string };
      setIsRunning(false);
      setPendingApproval(null);
      setErrorMsg(payload.error);
      void loadMessagesAndTelemetry(sid);
    });

    return () => {
      es.close();
    };
  }, [activeSession, loadMessagesAndTelemetry]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, pendingApproval]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !promptInput.trim() || isRunning) return;
    const text = promptInput.trim();
    setPromptInput('');
    setErrorMsg(null);
    setIsRunning(true);
    try {
      await apiRequest(`/api/sessions/${activeSession.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
    } catch (err) {
      setIsRunning(false);
      setErrorMsg((err as Error).message);
    }
  };

  const handleApproval = async (approved: boolean) => {
    if (!activeSession || !pendingApproval) return;
    await apiRequest(`/api/sessions/${activeSession.id}/approvals/${pendingApproval.message_id}`, {
      method: 'POST',
      body: JSON.stringify({ approved, feedback: rejectFeedback.trim() || undefined }),
    });
    setPendingApproval(null);
    setRejectFeedback('');
  };

  const handleCompactNow = async () => {
    if (!activeSession) return;
    const res = await apiRequest<{ compacted: boolean; tokens_before: number; tokens_after: number }>(
      `/api/sessions/${activeSession.id}/compact`,
      { method: 'POST' }
    );
    if (!res.compacted) {
      setStatusBanner('Not enough uncompacted messages to compact yet.');
    }
    await loadMessagesAndTelemetry(activeSession.id);
  };

  const handleAbort = async () => {
    if (!activeSession) return;
    await apiRequest(`/api/sessions/${activeSession.id}/abort`, { method: 'POST' });
    setIsRunning(false);
    setPendingApproval(null);
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamId) return;
    const created = await apiRequest<SessionRecord>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        title: newTitle.trim(),
        team: newTeamId,
        compaction_threshold_pct: newThreshold,
      }),
    });
    setNewModalOpen(false);
    setNewTitle('');
    setActiveSession(created);
    await loadSessions();
  };

  const handleDeleteSession = async (id: number) => {
    await apiRequest(`/api/sessions/${id}`, { method: 'DELETE' });
    if (activeSession?.id === id) setActiveSession(null);
    await loadSessions();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[calc(100vh-7.5rem)]">
      {/* Left Sidebar: Paginated Sessions List */}
      <section className="lg:col-span-4 xl:col-span-3 flex flex-col border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sessions</h2>
            <button
              type="button"
              onClick={() => setNewModalOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search sessions..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {sessions.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No sessions yet.</div>
          ) : (
            sessions.map((s) => {
              const selected = activeSession?.id === s.id;
              return (
                <div
                  key={s.id}
                  onClick={() => setActiveSession(s)}
                  className={`p-3 cursor-pointer flex items-start justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                    selected ? 'bg-blue-50/70 dark:bg-blue-950/30' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {s.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {s.team_name} · {s.team_type}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteSession(s.id);
                    }}
                    className="p-1 text-slate-400 hover:text-red-500 shrink-0"
                    title="Delete session"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
          <span>
            {pagination.page}/{pagination.totalPages}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="p-1 rounded border border-slate-200 dark:border-slate-800 disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="p-1 rounded border border-slate-200 dark:border-slate-800 disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Right Workspace: Live Streaming Chat Console */}
      <section className="lg:col-span-8 xl:col-span-9 flex flex-col border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        {!activeSession ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Select or create a session</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Each session connects to an agent team with live streaming, approvals, and context compaction.
            </p>
          </div>
        ) : (
          <>
            {/* Session Header Bar */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeSession.title}
                  </h2>
                  {isRunning && <Activity className="w-3.5 h-3.5 text-blue-500 animate-pulse shrink-0" />}
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  <span>Team:</span>
                  <RelationLink
                    to={`/teams?focus=${activeSession.team}`}
                    label={activeSession.team_name || `Team #${activeSession.team}`}
                  />
                  <span>·</span>
                  <span>{activeSession.team_type}</span>
                  {telemetry && (
                    <>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        Context {telemetry.context_usage_pct}% ({telemetry.uncompacted_tokens.toLocaleString()} /{' '}
                        {telemetry.context_limit_tokens.toLocaleString()})
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCompactNow()}
                  disabled={isRunning}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  Compact Now
                </button>
                <button
                  type="button"
                  onClick={() => setTelemetryOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  Telemetry
                </button>
                {isRunning && (
                  <button
                    type="button"
                    onClick={() => void handleAbort()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-700 whitespace-nowrap"
                  >
                    <Square className="w-3 h-3" />
                    Stop
                  </button>
                )}
              </div>
            </div>

            {statusBanner && (
              <div className="px-4 py-2 text-xs bg-blue-500/10 border-b border-blue-500/20 text-blue-700 dark:text-blue-300">
                {statusBanner}
              </div>
            )}

            {errorMsg && (
              <div className="px-4 py-2 text-xs bg-red-500/10 border-b border-red-500/20 text-red-600 dark:text-red-400">
                {errorMsg}
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {messages.length === 0 && !streamingText && (
                <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  Send a message to start the {activeSession.team_type} workflow. Try{' '}
                  <span className="font-mono">"list files"</span> or{' '}
                  <span className="font-mono">"run command with bash"</span> to test tool calls and approvals.
                </div>
              )}

              {messages.map((m) => {
                if (m.role === 'tool') {
                  return (
                    <details
                      key={m.id}
                      className="border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 rounded-md px-3 py-2 text-xs"
                    >
                      <summary className="cursor-pointer font-mono text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2">
                        <span>
                          Tool: {m.tool_name || 'mcp'} · {m.agent_name} · {m.status}
                        </span>
                      </summary>
                      {m.tool_args_json && (
                        <pre className="mt-2 p-2 rounded bg-slate-900 text-slate-200 font-mono text-[11px] overflow-x-auto">
                          Args: {m.tool_args_json}
                        </pre>
                      )}
                      <pre className="mt-2 p-2 rounded bg-slate-900 text-slate-200 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                        {m.content}
                      </pre>
                    </details>
                  );
                }

                const isUser = m.role === 'user';
                return (
                  <div key={m.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {isUser ? 'You' : m.agent_name || 'System'}
                      </span>
                      {m.to_agent_name && (
                        <span>
                          → {m.to_agent_name} ({m.visibility === 'private' ? 'Private' : 'Public'})
                        </span>
                      )}
                      {!m.to_agent_name && m.visibility === 'public_broadcast' && <span>→ All Teammates (Public)</span>}
                      {m.token_count > 0 && (
                        <span className="font-mono tabular-nums">
                          · {m.token_count.toLocaleString()} tok · {m.latency_ms}ms
                        </span>
                      )}
                    </div>
                    <div
                      className={`max-w-[85%] rounded-lg px-4 py-2.5 text-sm border ${
                        isUser
                          ? 'bg-blue-600 text-white border-blue-600'
                          : m.status === 'error'
                            ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      <div className="prose prose-sm dark:prose-invert max-w-none break-words">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Live Streaming Agent Bubble */}
              {(streamingAgent || streamingText) && (
                <div className="flex flex-col items-start">
                  <div className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold mb-1">
                    {streamingAgent || 'Agent'} · Streaming...
                  </div>
                  <div className="max-w-[85%] rounded-lg px-4 py-2.5 text-sm border border-blue-500/30 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
                    {streamingReasoning && (
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mb-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                        {streamingReasoning}
                      </div>
                    )}
                    <div className="prose prose-sm dark:prose-invert max-w-none break-words">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingText || '...'}</ReactMarkdown>
                    </div>
                  </div>
                </div>
              )}

              {/* Human-in-the-Loop Tool Approval Card */}
              {pendingApproval && (
                <div className="border border-amber-500/40 bg-amber-500/10 rounded-lg p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>
                      Approval Required: {pendingApproval.agent_name} wants to run tool "{pendingApproval.tool_name}"
                    </span>
                  </div>
                  <pre className="p-2.5 rounded bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto border border-slate-800">
                    {JSON.stringify(pendingApproval.arguments, null, 2)}
                  </pre>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={rejectFeedback}
                      onChange={(e) => setRejectFeedback(e.target.value)}
                      placeholder="Optional rejection feedback returned to agent..."
                      className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleApproval(false)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleApproval(true)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve & Run
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSend}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
            >
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                disabled={isRunning}
                placeholder={isRunning ? 'Waiting for team workflow...' : 'Send a task or message to the team...'}
                className="flex-1 px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={isRunning || !promptInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </>
        )}
      </section>

      {/* New Session Modal */}
      <ModalDrawer open={newModalOpen} onClose={() => setNewModalOpen(false)} title="Create Session">
        <form onSubmit={handleCreateSession} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Session Title *</label>
            <input
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Architecture Review Run"
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <RelationSelect
            label="Agent Team"
            required
            options={teamOptions}
            value={newTeamId}
            onChange={setNewTeamId}
            placeholder="Select a team..."
          />
          <div>
            <label className="block text-xs font-medium mb-1">Auto-Compaction Threshold (%)</label>
            <input
              type="number"
              min={20}
              max={98}
              value={newThreshold}
              onChange={(e) => setNewThreshold(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setNewModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Create Session
            </button>
          </div>
        </form>
      </ModalDrawer>

      {/* Telemetry Modal */}
      <ModalDrawer open={telemetryOpen} onClose={() => setTelemetryOpen(false)} title="Session Token & Cost Telemetry" widthClass="max-w-2xl">
        {telemetry && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Total Tokens</div>
                <div className="text-base font-semibold font-mono tabular-nums mt-0.5">
                  {telemetry.total_tokens.toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Estimated Cost</div>
                <div className="text-base font-semibold font-mono tabular-nums mt-0.5">
                  ${telemetry.total_cost_usd.toFixed(5)}
                </div>
              </div>
              <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Context Usage</div>
                <div className="text-base font-semibold font-mono tabular-nums mt-0.5">
                  {telemetry.context_usage_pct}%
                </div>
              </div>
              <div className="p-3 rounded border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Compactions</div>
                <div className="text-base font-semibold font-mono tabular-nums mt-0.5">
                  {telemetry.compaction_count}
                </div>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Participant</th>
                    <th className="px-3 py-2 text-right">Messages</th>
                    <th className="px-3 py-2 text-right">Tokens</th>
                    <th className="px-3 py-2 text-right">Cost ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {telemetry.by_agent.map((item) => (
                    <tr key={item.agent_name}>
                      <td className="px-3 py-2 font-medium">{item.agent_name}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{item.message_count}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{item.total_tokens.toLocaleString()}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{item.cost_usd.toFixed(5)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </ModalDrawer>
    </div>
  );
}
