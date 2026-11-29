import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { AgentRecord, PaginatedResponse, TeamRecord, TeamWorkflowType } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';
import { RelationLink } from '../components/ui/RelationLink';
import { MultiRelationSelect, RelationOption, RelationSelect } from '../components/ui/RelationSelect';

interface TeamFormState {
  name: string;
  description: string;
  type: TeamWorkflowType;
  leader_agent: number | null;
  max_turns: number;
  max_handoffs: number;
  worker_ids: number[];
}

const EMPTY_FORM: TeamFormState = {
  name: '',
  description: '',
  type: 'Sequential',
  leader_agent: null,
  max_turns: 20,
  max_handoffs: 12,
  worker_ids: [],
};

export function TeamsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<TeamRecord[]>([]);
  const [agentOptions, setAgentOptions] = useState<RelationOption[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<TeamFormState>(EMPTY_FORM);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, type: typeFilter });
      const res = await apiRequest<PaginatedResponse<TeamRecord>>(`/api/teams${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search, typeFilter]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    apiRequest<PaginatedResponse<AgentRecord>>('/api/agents?pageSize=100')
      .then((res) =>
        setAgentOptions(
          res.data
            .filter((a) => !a.is_system)
            .map((a) => ({ id: a.id, label: a.name, subtitle: a.description }))
        )
      )
      .catch(() => undefined);
  }, []);

  const openEdit = useCallback((row: TeamRecord) => {
    setEditingId(row.id);
    setForm({
      name: row.name,
      description: row.description || '',
      type: row.type,
      leader_agent: row.leader_agent,
      max_turns: row.max_turns,
      max_handoffs: row.max_handoffs,
      worker_ids: (row.workers || []).sort((a, b) => a.order_index - b.order_index).map((w) => w.agent),
    });
    setErrorMsg(null);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId) return;
    apiRequest<TeamRecord>(`/api/teams/${focusId}`)
      .then((rec) => {
        openEdit(rec);
        setSearchParams({}, { replace: true });
      })
      .catch(() => undefined);
  }, [searchParams, setSearchParams, openEdit]);

  const moveWorker = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= form.worker_ids.length) return;
    const copy = [...form.worker_ids];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setForm({ ...form, worker_ids: copy });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        type: form.type,
        leader_agent: form.type === 'Hierarchical' ? form.leader_agent : null,
        max_turns: Number(form.max_turns),
        max_handoffs: Number(form.max_handoffs),
        workers: form.worker_ids
          .filter((id) => form.type !== 'Hierarchical' || id !== form.leader_agent)
          .map((agent, order_index) => ({ agent, order_index })),
      };
      if (editingId) {
        await apiRequest(`/api/teams/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/teams', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleExport = async (row: TeamRecord) => {
    const data = await apiRequest<Record<string, unknown>>(`/api/teams/${row.id}/export`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${row.name.toLowerCase().replace(/\s+/g, '-')}.team.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/teams/import', { method: 'POST', body: importJson });
      setImportOpen(false);
      setImportJson('');
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDelete = async (row: TeamRecord) => {
    await apiRequest(`/api/teams/${row.id}`, { method: 'DELETE' });
    await loadRows();
  };

  const columns: ColumnDef<TeamRecord>[] = [
    {
      key: 'name',
      header: 'Team',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {r.type} · max {r.max_turns} turns
          </div>
        </div>
      ),
    },
    {
      key: 'leader',
      header: 'Leader',
      render: (r) =>
        r.leader_agent ? (
          <RelationLink
            to={`/agents?focus=${r.leader_agent}`}
            label={r.leader_agent_name || `Agent #${r.leader_agent}`}
          />
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'workers',
      header: 'Workers',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {(r.workers || []).length === 0 ? (
            <span className="text-slate-400">None</span>
          ) : (
            (r.workers || []).map((w, i) => (
              <span key={w.agent} className="inline-flex items-center gap-1">
                {i > 0 && <span className="text-slate-400">{r.type === 'Sequential' ? '→' : '·'}</span>}
                <RelationLink to={`/agents?focus=${w.agent}`} label={w.agent_name || `#${w.agent}`} />
              </span>
            ))
          )}
        </div>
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
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete(r)}
            className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Agent Teams</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Orchestrate Sequential pipelines, Hierarchical leader-worker crews, or Autonomous peer teams.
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
            New Team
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
        searchPlaceholder="Search teams..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {(['', 'Sequential', 'Hierarchical', 'Autonomous'] as const).map((t) => (
              <button
                key={t || 'all'}
                type="button"
                onClick={() => {
                  setTypeFilter(t);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  typeFilter === t
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t === '' ? 'All Workflows' : t}
              </button>
            ))}
          </div>
        }
        emptyTitle="No teams configured"
        emptyDescription="Create a Sequential, Hierarchical, or Autonomous team to launch chat sessions."
      />

      <ModalDrawer open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Edit Team' : 'Create Team'} widthClass="max-w-3xl">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Team Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Workflow Mode *</label>
              <select
                value={form.type}
                onChange={(e) => {
                  const nextType = e.target.value as TeamWorkflowType;
                  setForm({
                    ...form,
                    type: nextType,
                    leader_agent: nextType === 'Hierarchical' ? form.leader_agent : null,
                  });
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="Sequential">Sequential</option>
                <option value="Hierarchical">Hierarchical</option>
                <option value="Autonomous">Autonomous</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Description</label>
            <input
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          {form.type === 'Hierarchical' && (
            <RelationSelect
              label="Leader Agent (cannot be in workers list)"
              required
              options={agentOptions}
              value={form.leader_agent}
              onChange={(val) =>
                setForm({
                  ...form,
                  leader_agent: val,
                  worker_ids: form.worker_ids.filter((w) => w !== val),
                })
              }
              placeholder="Select leader agent..."
            />
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Max Turns Guardrail</label>
              <input
                type="number"
                min={1}
                max={100}
                value={form.max_turns}
                onChange={(e) => setForm({ ...form, max_turns: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Max Backward Handoffs</label>
              <input
                type="number"
                min={1}
                max={50}
                value={form.max_handoffs}
                onChange={(e) => setForm({ ...form, max_handoffs: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          <MultiRelationSelect
            label="Worker Agents"
            options={agentOptions.filter((a) => form.type !== 'Hierarchical' || a.id !== form.leader_agent)}
            values={form.worker_ids}
            onChange={(ids) => setForm({ ...form, worker_ids: ids })}
          />

          {form.type === 'Sequential' && form.worker_ids.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">Sequential Execution Order</label>
              <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-200 dark:divide-slate-800">
                {form.worker_ids.map((wid, idx) => {
                  const found = agentOptions.find((a) => a.id === wid);
                  return (
                    <div key={wid} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span>
                        <span className="font-mono text-slate-400 mr-2">{idx + 1}.</span>
                        {found?.label || `Agent #${wid}`}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveWorker(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveWorker(idx, 1)}
                          disabled={idx === form.worker_ids.length - 1}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Save Team
            </button>
          </div>
        </form>
      </ModalDrawer>

      <ModalDrawer open={importOpen} onClose={() => setImportOpen(false)} title="Import Team JSON">
        <form onSubmit={handleImport} className="space-y-4">
          <textarea
            required
            rows={10}
            value={importJson}
            onChange={(e) => setImportJson(e.target.value)}
            placeholder="Paste exported .team.json contents..."
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setImportOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Import Team
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
