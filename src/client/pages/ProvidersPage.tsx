import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, Pencil, Plus, Trash2 } from 'lucide-react';
import { PaginatedResponse, ProviderCompatibility, ProviderRecord } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';

interface ProviderFormState {
  provider_id: string;
  display_name: string;
  base_url: string;
  api_key: string;
  compatible_with: ProviderCompatibility;
  is_local: boolean;
  is_mock: boolean;
  description: string;
}

const EMPTY_FORM: ProviderFormState = {
  provider_id: '',
  display_name: '',
  base_url: 'https://api.openai.com/v1',
  api_key: '',
  compatible_with: 'openai',
  is_local: false,
  is_mock: false,
  description: '',
};

export function ProvidersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState<ProviderRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [compatFilter, setCompatFilter] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ProviderFormState>(EMPTY_FORM);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testBanner, setTestBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, compatible_with: compatFilter });
      const res = await apiRequest<PaginatedResponse<ProviderRecord>>(`/api/providers${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [page, search, compatFilter]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const openEdit = useCallback((row: ProviderRecord) => {
    setEditingId(row.id);
    setForm({
      provider_id: row.provider_id,
      display_name: row.display_name,
      base_url: row.base_url,
      api_key: row.api_key_masked || '',
      compatible_with: row.compatible_with,
      is_local: row.is_local,
      is_mock: row.is_mock,
      description: row.description || '',
    });
    setErrorMsg(null);
    setModalOpen(true);
  }, []);

  // Open detail/edit modal if navigated via clickable RelationLink (?focus=id)
  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId) return;
    apiRequest<ProviderRecord>(`/api/providers/${focusId}`)
      .then((rec) => {
        openEdit(rec);
        setSearchParams({}, { replace: true });
      })
      .catch(() => undefined);
  }, [searchParams, setSearchParams, openEdit]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const payload = {
        ...form,
        api_key: form.api_key.trim() ? form.api_key.trim() : null,
        description: form.description.trim() || null,
      };
      if (editingId) {
        await apiRequest(`/api/providers/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/providers', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDelete = async (row: ProviderRecord) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/api/providers/${row.id}`, { method: 'DELETE' });
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleTest = async (row: ProviderRecord) => {
    setTestBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(`/api/providers/${row.id}/test`, {
        method: 'POST',
      });
      setTestBanner({ ok: res.ok, text: `${row.display_name}: ${res.message}` });
    } catch (err) {
      setTestBanner({ ok: false, text: (err as Error).message });
    }
  };

  const columns: ColumnDef<ProviderRecord>[] = [
    {
      key: 'display_name',
      header: 'Provider',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.display_name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {r.provider_id} · {r.compatible_with}
            {r.is_local ? ' · local' : ''}
            {r.is_mock ? ' · mock' : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'base_url',
      header: 'Endpoint URL',
      render: (r) => <span className="font-mono text-xs text-slate-600 dark:text-slate-300">{r.base_url}</span>,
    },
    {
      key: 'api_key',
      header: 'Credential',
      render: (r) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          {r.has_api_key ? r.api_key_masked : r.compatible_with === 'google' ? 'Server GEMINI_API_KEY' : 'None'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleTest(r)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Activity className="w-3.5 h-3.5" />
            Test
          </button>
          <button
            type="button"
            onClick={() => openEdit(r)}
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Edit"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete(r)}
            className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
            title="Delete"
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
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">LLM Providers</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Register cloud, local (Ollama / LM Studio / llama.cpp), or mock endpoints.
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
          New Provider
        </button>
      </div>

      {testBanner && (
        <div
          className={`px-4 py-2.5 text-xs rounded-md border ${
            testBanner.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {testBanner.text}
        </div>
      )}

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
        searchPlaceholder="Search providers by name, slug, or URL..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {(['', 'openai', 'anthropic', 'google', 'none'] as const).map((c) => (
              <button
                key={c || 'all'}
                type="button"
                onClick={() => {
                  setCompatFilter(c);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  compatFilter === c
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {c === '' ? 'All' : c}
              </button>
            ))}
          </div>
        }
        emptyTitle="No providers found"
        emptyDescription="Add a cloud, local, or mock provider endpoint to register LLMs."
      />

      <ModalDrawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Provider' : 'Create Provider'}
        subtitle="Base URLs are non-unique so multiple keys or mock profiles can share endpoints."
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Provider Slug *</label>
              <input
                required
                value={form.provider_id}
                onChange={(e) => setForm({ ...form, provider_id: e.target.value })}
                placeholder="e.g. ollama-local"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Display Name *</label>
              <input
                required
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                placeholder="e.g. Local Ollama"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Base URL *</label>
              <input
                required
                value={form.base_url}
                onChange={(e) => setForm({ ...form, base_url: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Compatible With *</label>
              <select
                value={form.compatible_with}
                onChange={(e) => setForm({ ...form, compatible_with: e.target.value as ProviderCompatibility })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="openai">openai</option>
                <option value="anthropic">anthropic</option>
                <option value="google">google</option>
                <option value="none">none (mock / custom)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">API Key (optional for local / Google env fallback)</label>
            <input
              type="password"
              value={form.api_key}
              onChange={(e) => setForm({ ...form, api_key: e.target.value })}
              placeholder="Leave unchanged or empty to use server GEMINI_API_KEY"
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_local}
                onChange={(e) => setForm({ ...form, is_local: e.target.checked })}
              />
              Local Runtime
            </label>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_mock}
                onChange={(e) => setForm({ ...form, is_mock: e.target.checked })}
              />
              Mock / Offline Simulator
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
              Save Provider
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
