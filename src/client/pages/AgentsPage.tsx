import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Eye, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import {
  AgentOutputType,
  AgentRecord,
  LlmRecord,
  McpRecord,
  PaginatedResponse,
  SkillRecord,
  ToolRecord,
} from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';
import { RelationLink } from '../components/ui/RelationLink';
import { MultiRelationSelect, RelationOption, RelationSelect } from '../components/ui/RelationSelect';

interface AgentFormState {
  name: string;
  description: string;
  llm: number | null;
  directions: string;
  output_type: AgentOutputType;
  output_schema: string;
  output_directions: string;
  max_output: string;
  temperature: number;
  note: string;
  tool_ids: number[];
  mcp_ids: number[];
  skill_ids: number[];
  ask_contact_ids: number[];
  delegate_contact_ids: number[];
}

const EMPTY_FORM: AgentFormState = {
  name: '',
  description: '',
  llm: null,
  directions: '',
  output_type: 'text',
  output_schema: '',
  output_directions: '',
  max_output: '',
  temperature: 0.6,
  note: '',
  tool_ids: [],
  mcp_ids: [],
  skill_ids: [],
  ask_contact_ids: [],
  delegate_contact_ids: [],
};

export function AgentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<AgentRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [llmOptions, setLlmOptions] = useState<RelationOption[]>([]);
  const [toolOptions, setToolOptions] = useState<RelationOption[]>([]);
  const [mcpOptions, setMcpOptions] = useState<RelationOption[]>([]);
  const [skillOptions, setSkillOptions] = useState<RelationOption[]>([]);
  const [agentOptions, setAgentOptions] = useState<RelationOption[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<AgentFormState>(EMPTY_FORM);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Prompt Previewer & Import state
  const [previewData, setPreviewData] = useState<{
    agentName: string;
    systemPrompt: string;
    estimatedTokens: number;
  } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search });
      const res = await apiRequest<PaginatedResponse<AgentRecord>>(`/api/agents${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  const loadLookups = useCallback(async () => {
    const [llms, tools, mcps, skills, agents] = await Promise.all([
      apiRequest<PaginatedResponse<LlmRecord>>('/api/llms?type=normal&pageSize=100'),
      apiRequest<PaginatedResponse<ToolRecord>>('/api/tools?is_active=true&pageSize=100'),
      apiRequest<PaginatedResponse<McpRecord>>('/api/mcps?pageSize=100'),
      apiRequest<PaginatedResponse<SkillRecord>>('/api/skills?pageSize=100'),
      apiRequest<PaginatedResponse<AgentRecord>>('/api/agents?pageSize=100'),
    ]);
    setLlmOptions(
      llms.data.map((l) => ({ id: l.id, label: l.display_name, subtitle: `${l.llm_id} · ${l.provider_name || ''}` }))
    );
    setToolOptions(tools.data.map((t) => ({ id: t.id, label: t.name, subtitle: t.description })));
    setMcpOptions(mcpOptionsFrom(mcps.data));
    setSkillOptions(skills.data.map((s) => ({ id: s.id, label: s.name, subtitle: s.description })));
    setAgentOptions(agents.data.map((a) => ({ id: a.id, label: a.name, subtitle: a.description })));
  }, []);

  function mcpOptionsFrom(data: McpRecord[]): RelationOption[] {
    return data.map((m) => ({
      id: m.id,
      label: m.display_name,
      subtitle: `${m.cached_tools.length} tool(s) · ${m.endpoint_url}`,
    }));
  }

  useEffect(() => {
    void loadRows();
    void loadLookups();
  }, [loadRows, loadLookups]);

  const openEdit = useCallback((row: AgentRecord) => {
    setEditingId(row.id);
    setForm({
      name: row.name,
      description: row.description || '',
      llm: row.llm,
      directions: row.directions || '',
      output_type: row.output_type,
      output_schema: row.output_schema || '',
      output_directions: row.output_directions || '',
      max_output: row.max_output ? String(row.max_output) : '',
      temperature: row.temperature ?? 0.6,
      note: row.note || '',
      tool_ids: row.tool_ids || [],
      mcp_ids: (row.mcp_links || []).map((m) => m.mcp),
      skill_ids: row.skill_ids || [],
      ask_contact_ids: (row.contacts || []).filter((c) => c.ask_or_delegate === 'ask').map((c) => c.contact),
      delegate_contact_ids: (row.contacts || []).filter((c) => c.ask_or_delegate === 'delegate').map((c) => c.contact),
    });
    setErrorMsg(null);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId) return;
    apiRequest<AgentRecord>(`/api/agents/${focusId}`)
      .then((rec) => {
        openEdit(rec);
        setSearchParams({}, { replace: true });
      })
      .catch(() => undefined);
  }, [searchParams, setSearchParams, openEdit]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.llm) {
      setErrorMsg('Please select a Normal LLM.');
      return;
    }
    setErrorMsg(null);
    try {
      const contacts = [
        ...form.ask_contact_ids.map((id) => ({ contact: id, ask_or_delegate: 'ask' as const })),
        ...form.delegate_contact_ids.map((id) => ({ contact: id, ask_or_delegate: 'delegate' as const })),
      ];
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        llm: form.llm,
        directions: form.directions || null,
        output_type: form.output_type,
        output_schema: form.output_schema.trim() || null,
        output_directions: form.output_directions.trim() || null,
        max_output: form.max_output ? Number(form.max_output) : null,
        temperature: Number(form.temperature),
        note: form.note.trim() || null,
        tool_ids: form.tool_ids,
        mcp_links: form.mcp_ids.map((mcp) => ({ mcp, require_approval_override: null })),
        skill_ids: form.skill_ids,
        contacts,
      };
      if (editingId) {
        await apiRequest(`/api/agents/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/agents', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
      await loadLookups();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handlePreviewPrompt = async (row: AgentRecord) => {
    const res = await apiRequest<{ systemPrompt: string; estimatedTokens: number }>(
      `/api/agents/${row.id}/preview-prompt`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    setPreviewData({
      agentName: row.name,
      systemPrompt: res.systemPrompt,
      estimatedTokens: res.estimatedTokens,
    });
  };

  const handleExport = async (row: AgentRecord) => {
    const data = await apiRequest<Record<string, unknown>>(`/api/agents/${row.id}/export`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${row.name.toLowerCase().replace(/\s+/g, '-')}.agent.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsed = JSON.parse(importJson);
      await apiRequest('/api/agents/import', { method: 'POST', body: JSON.stringify(parsed) });
      setImportOpen(false);
      setImportJson('');
      await loadRows();
      await loadLookups();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDelete = async (row: AgentRecord) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/api/agents/${row.id}`, { method: 'DELETE' });
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const columns: ColumnDef<AgentRecord>[] = [
    {
      key: 'name',
      header: 'Agent',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">
            {r.name}
            {r.is_system ? <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">System</span> : null}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-md">
            {r.description || 'No description'}
          </div>
        </div>
      ),
    },
    {
      key: 'llm',
      header: 'LLM',
      render: (r) => <RelationLink to={`/llms?focus=${r.llm}`} label={r.llm_name || `LLM #${r.llm}`} />,
    },
    {
      key: 'capabilities',
      header: 'Attached',
      render: (r) => (
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {r.tools?.length || 0} tools · {r.mcp_links?.length || 0} MCPs · {r.skills?.length || 0} skills
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handlePreviewPrompt(r)}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Preview Handlebars System Prompt"
          >
            <Eye className="w-3.5 h-3.5" />
            Prompt
          </button>
          <button
            type="button"
            onClick={() => void handleExport(r)}
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Export JSON"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openEdit(r)}
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Edit"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          {!r.is_system && (
            <button
              type="button"
              onClick={() => void handleDelete(r)}
              className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
              title="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Agents</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure agents with normal LLMs, watched tools, remote MCPs, skills, contacts, and Handlebars prompt previews.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm(EMPTY_FORM);
              setErrorMsg(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Agent
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-md border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400">
          {errorMsg}
        </div>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={loading}
        pagination={pagination}
        search={search}
        onSearchChange={(val) => {
          setSearch(val);
          setPage(1);
        }}
        onPageChange={setPage}
        searchPlaceholder="Search agents..."
        emptyTitle="No agents configured"
        emptyDescription="Create an AI agent with a normal LLM, instructions, and permitted tools."
      />

      <ModalDrawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Agent' : 'Create Agent'}
        widthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Agent Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <RelationSelect
              label="Normal LLM"
              required
              options={llmOptions}
              value={form.llm}
              onChange={(val) => setForm({ ...form, llm: val })}
              placeholder="Search normal LLMs..."
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Description (shown to coworkers)</label>
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">System Directions</label>
            <textarea
              rows={4}
              value={form.directions}
              onChange={(e) => setForm({ ...form, directions: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Output Type</label>
              <select
                value={form.output_type}
                onChange={(e) => setForm({ ...form, output_type: e.target.value as AgentOutputType })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="text">text</option>
                <option value="json">json</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Temperature</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Max Output Tokens</label>
              <input
                type="number"
                value={form.max_output}
                onChange={(e) => setForm({ ...form, max_output: e.target.value })}
                placeholder="Default"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          {form.output_type === 'json' && (
            <div>
              <label className="block text-xs font-medium mb-1">Output JSON Schema / Template</label>
              <textarea
                rows={3}
                value={form.output_schema}
                onChange={(e) => setForm({ ...form, output_schema: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <MultiRelationSelect
              label="Permitted Local Tools"
              options={toolOptions}
              values={form.tool_ids}
              onChange={(ids) => setForm({ ...form, tool_ids: ids })}
            />
            <MultiRelationSelect
              label="Permitted Remote MCPs"
              options={mcpOptions}
              values={form.mcp_ids}
              onChange={(ids) => setForm({ ...form, mcp_ids: ids })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <MultiRelationSelect
              label="Assigned Skills"
              options={skillOptions}
              values={form.skill_ids}
              onChange={(ids) => setForm({ ...form, skill_ids: ids })}
            />
            <MultiRelationSelect
              label="Contacts (Ask)"
              options={agentOptions.filter((a) => a.id !== editingId)}
              values={form.ask_contact_ids}
              onChange={(ids) => setForm({ ...form, ask_contact_ids: ids })}
            />
            <MultiRelationSelect
              label="Contacts (Delegate)"
              options={agentOptions.filter((a) => a.id !== editingId)}
              values={form.delegate_contact_ids}
              onChange={(ids) => setForm({ ...form, delegate_contact_ids: ids })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Save Agent
            </button>
          </div>
        </form>
      </ModalDrawer>

      {/* Handlebars Prompt Previewer & Dry-Run Debugger */}
      <ModalDrawer
        open={Boolean(previewData)}
        onClose={() => setPreviewData(null)}
        title={previewData ? `Compiled System Prompt: ${previewData.agentName}` : ''}
        subtitle={previewData ? `Estimated prompt tokens: ~${previewData.estimatedTokens.toLocaleString()}` : ''}
        widthClass="max-w-3xl"
      >
        {previewData && (
          <pre className="p-4 rounded-md bg-slate-950 text-slate-100 text-xs font-mono whitespace-pre-wrap border border-slate-800 max-h-[65vh] overflow-y-auto">
            {previewData.systemPrompt || '(Empty system prompt)'}
          </pre>
        )}
      </ModalDrawer>

      {/* Import Agent JSON */}
      <ModalDrawer open={importOpen} onClose={() => setImportOpen(false)} title="Import Agent JSON">
        <form onSubmit={handleImport} className="space-y-4">
          <textarea
            required
            rows={10}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder="Paste exported .agent.json contents..."
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Import Agent
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
