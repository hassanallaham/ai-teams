import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { LlmRecord, LlmType, PaginatedResponse, ProviderRecord } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';
import { RelationLink } from '../components/ui/RelationLink';
import { RelationOption, RelationSelect } from '../components/ui/RelationSelect';

interface LlmFormState {
  provider: number | null;
  llm_id: string;
  display_name: string;
  type: LlmType;
  dimensions: string;
  context_size: number;
  is_reasoner: boolean;
  has_vision_capability: boolean;
  trained_tool_calling: boolean;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
  description: string;
}

const EMPTY_FORM: LlmFormState = {
  provider: null,
  llm_id: '',
  display_name: '',
  type: 'normal',
  dimensions: '1536',
  context_size: 128000,
  is_reasoner: true,
  has_vision_capability: false,
  trained_tool_calling: true,
  input_cost_per_1m: 0,
  output_cost_per_1m: 0,
  description: '',
};

export function LlmsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<LlmRecord[]>([]);
  const [providerOptions, setProviderOptions] = useState<RelationOption[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<LlmFormState>(EMPTY_FORM);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, type: typeFilter });
      const res = await apiRequest<PaginatedResponse<LlmRecord>>(`/api/llms${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [page, search, typeFilter]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    apiRequest<PaginatedResponse<ProviderRecord>>('/api/providers?pageSize=100')
      .then((res) =>
        setProviderOptions(
          res.data.map((p) => ({
            id: p.id,
            label: p.display_name,
            subtitle: `${p.provider_id} · ${p.compatible_with}`,
          }))
        )
      )
      .catch(() => undefined);
  }, []);

  const openEdit = useCallback((row: LlmRecord) => {
    setEditingId(row.id);
    setForm({
      provider: row.provider,
      llm_id: row.llm_id,
      display_name: row.display_name,
      type: row.type,
      dimensions: row.dimensions ? String(row.dimensions) : '1536',
      context_size: row.context_size,
      is_reasoner: row.is_reasoner,
      has_vision_capability: row.has_vision_capability,
      trained_tool_calling: row.trained_tool_calling,
      input_cost_per_1m: row.input_cost_per_1m,
      output_cost_per_1m: row.output_cost_per_1m,
      description: row.description || '',
    });
    setErrorMsg(null);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId) return;
    apiRequest<LlmRecord>(`/api/llms/${focusId}`)
      .then((rec) => {
        openEdit(rec);
        setSearchParams({}, { replace: true });
      })
      .catch(() => undefined);
  }, [searchParams, setSearchParams, openEdit]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.provider) {
      setErrorMsg('Please select a Provider.');
      return;
    }
    setErrorMsg(null);
    try {
      const payload = {
        provider: form.provider,
        llm_id: form.llm_id.trim(),
        display_name: form.display_name.trim(),
        type: form.type,
        dimensions: form.type === 'embedder' ? Number(form.dimensions) : null,
        context_size: Number(form.context_size),
        is_reasoner: form.is_reasoner,
        has_vision_capability: form.has_vision_capability,
        trained_tool_calling: form.trained_tool_calling,
        input_cost_per_1m: Number(form.input_cost_per_1m || 0),
        output_cost_per_1m: Number(form.output_cost_per_1m || 0),
        description: form.description.trim() || null,
      };
      if (editingId) {
        await apiRequest(`/api/llms/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/llms', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDelete = async (row: LlmRecord) => {
    try {
      await apiRequest(`/api/llms/${row.id}`, { method: 'DELETE' });
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const columns: ColumnDef<LlmRecord>[] = [
    {
      key: 'display_name',
      header: 'Model',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.display_name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {r.llm_id} · {r.type}
            {r.type === 'embedder' && r.dimensions ? ` · ${r.dimensions}d` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      render: (r) => <RelationLink to={`/providers?focus=${r.provider}`} label={r.provider_name || `Provider #${r.provider}`} />,
    },
    {
      key: 'capabilities',
      header: 'Capabilities',
      render: (r) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {[
            r.is_reasoner ? 'Reasoning' : null,
            r.has_vision_capability ? 'Vision' : null,
            r.trained_tool_calling ? 'Tools' : 'Prompt-Tools',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      ),
    },
    {
      key: 'context_size',
      header: 'Context',
      align: 'right',
      render: (r) => <span>{r.context_size.toLocaleString()}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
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
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Unified LLMs Registry</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Manage normal chat models, vector embedders (with dimensions), and rerankers in one unified registry.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setForm(EMPTY_FORM);
            setErrorMsg(null);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New LLM
        </button>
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
        searchPlaceholder="Search models by ID, name, or provider..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {(['', 'normal', 'embedder', 'reranker'] as const).map((t) => (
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
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t === '' ? 'All Types' : t}
              </button>
            ))}
          </div>
        }
        emptyTitle="No LLMs registered"
        emptyDescription="Register a normal, embedder, or reranker LLM under a provider."
      />

      <ModalDrawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit LLM' : 'Register LLM'}
        subtitle="Embedders require explicit vector dimensions; only normal LLMs can be assigned to agents."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <RelationSelect
            label="Provider"
            required
            options={providerOptions}
            value={form.provider}
            onChange={(val) => setForm({ ...form, provider: val })}
            placeholder="Search provider by name..."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Model Identifier (llm_id) *</label>
              <input
                required
                value={form.llm_id}
                onChange={(e) => setForm({ ...form, llm_id: e.target.value })}
                placeholder="e.g. gemini-4-hydrogen"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Display Name *</label>
              <input
                required
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                placeholder="e.g. Gemini 4 Hydrogen"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Model Type *</label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as LlmType })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="normal">normal</option>
                <option value="embedder">embedder</option>
                <option value="reranker">reranker</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Context Size (tokens) *</label>
              <input
                type="number"
                required
                min={256}
                value={form.context_size}
                onChange={(e) => setForm({ ...form, context_size: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            {form.type === 'embedder' && (
              <div>
                <label className="block text-xs font-medium mb-1">Dimensions *</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={form.dimensions}
                  onChange={(e) => setForm({ ...form, dimensions: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Input Cost / 1M Tokens ($)</label>
              <input
                type="number"
                step="0.001"
                min={0}
                value={form.input_cost_per_1m}
                onChange={(e) => setForm({ ...form, input_cost_per_1m: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Output Cost / 1M Tokens ($)</label>
              <input
                type="number"
                step="0.001"
                min={0}
                value={form.output_cost_per_1m}
                onChange={(e) => setForm({ ...form, output_cost_per_1m: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_reasoner}
                onChange={(e) => setForm({ ...form, is_reasoner: e.target.checked })}
              />
              Reasoning Model
            </label>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.has_vision_capability}
                onChange={(e) => setForm({ ...form, has_vision_capability: e.target.checked })}
              />
              Vision Capability
            </label>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.trained_tool_calling}
                onChange={(e) => setForm({ ...form, trained_tool_calling: e.target.checked })}
              />
              Trained Tool Calling
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700"
            >
              Save LLM
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
