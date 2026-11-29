import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { McpAuthType, McpRecord, McpTransport, PaginatedResponse } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';

interface McpFormState {
  name: string;
  display_name: string;
  transport: McpTransport;
  endpoint_url: string;
  auth_type: McpAuthType;
  auth_config_json: string;
  is_enabled: boolean;
  description: string;
}

const EMPTY_FORM: McpFormState = {
  name: '',
  display_name: '',
  transport: 'streamable_http',
  endpoint_url: '',
  auth_type: 'none',
  auth_config_json: '',
  is_enabled: true,
  description: '',
};

export function McpsPage() {
  const [rows, setRows] = useState<McpRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<McpFormState>(EMPTY_FORM);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search });
      const res = await apiRequest<PaginatedResponse<McpRecord>>(`/api/mcps${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const payload = {
        ...form,
        auth_config_json: form.auth_config_json.trim() || null,
        description: form.description.trim() || null,
      };
      if (editingId) {
        await apiRequest(`/api/mcps/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/mcps', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
    } catch (err) {
      setBanner({ ok: false, text: (err as Error).message });
    }
  };

  const handleSync = async (row: McpRecord) => {
    setBanner(null);
    try {
      const res = await apiRequest<{ discovered_count: number }>(`/api/mcps/${row.id}/sync`, { method: 'POST' });
      setBanner({ ok: true, text: `Discovered ${res.discovered_count} tool(s) from "${row.display_name}".` });
      await loadRows();
    } catch (err) {
      setBanner({ ok: false, text: (err as Error).message });
    }
  };

  const handleDelete = async (row: McpRecord) => {
    await apiRequest(`/api/mcps/${row.id}`, { method: 'DELETE' });
    await loadRows();
  };

  const columns: ColumnDef<McpRecord>[] = [
    {
      key: 'display_name',
      header: 'Remote MCP Server',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.display_name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {r.name} · {r.transport} · {r.is_enabled ? 'Enabled' : 'Disabled'}
          </div>
        </div>
      ),
    },
    {
      key: 'endpoint_url',
      header: 'Remote Endpoint',
      render: (r) => <span className="font-mono text-xs">{r.endpoint_url}</span>,
    },
    {
      key: 'tools_count',
      header: 'Cached Tools',
      align: 'right',
      render: (r) => <span>{r.cached_tools.length}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleSync(r)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Discover
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(r.id);
              setForm({
                name: r.name,
                display_name: r.display_name,
                transport: r.transport,
                endpoint_url: r.endpoint_url,
                auth_type: r.auth_type,
                auth_config_json: '',
                is_enabled: r.is_enabled,
                description: r.description || '',
              });
              setModalOpen(true);
            }}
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
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Remote MCP Servers</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Register external Streamable HTTP or SSE MCP endpoints and permit specific agents to use them.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setForm(EMPTY_FORM);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Remote MCP
        </button>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 text-xs rounded-md border ${
            banner.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
          }`}
        >
          {banner.text}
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
        searchPlaceholder="Search remote MCP servers..."
        emptyTitle="No remote MCP servers registered"
        emptyDescription="Add a remote Streamable HTTP or SSE MCP server endpoint to discover its tools."
      />

      <ModalDrawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Remote MCP' : 'Register Remote MCP'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Slug Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. github_mcp"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Display Name *</label>
              <input
                required
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                placeholder="e.g. GitHub Remote MCP"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Endpoint URL *</label>
              <input
                required
                type="url"
                value={form.endpoint_url}
                onChange={(e) => setForm({ ...form, endpoint_url: e.target.value })}
                placeholder="https://mcp.example.com/mcp"
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Transport</label>
              <select
                value={form.transport}
                onChange={(e) => setForm({ ...form, transport: e.target.value as McpTransport })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="streamable_http">streamable_http</option>
                <option value="sse">sse</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Auth Type</label>
              <select
                value={form.auth_type}
                onChange={(e) => setForm({ ...form, auth_type: e.target.value as McpAuthType })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              >
                <option value="none">none</option>
                <option value="bearer">bearer</option>
                <option value="api_key_header">api_key_header</option>
                <option value="custom_headers">custom_headers</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_enabled}
                  onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
                />
                Enabled
              </label>
            </div>
          </div>

          {form.auth_type !== 'none' && (
            <div>
              <label className="block text-xs font-medium mb-1">
                Auth Config JSON (e.g. {'{"token":"..."}'} or leave blank on edit to preserve)
              </label>
              <textarea
                rows={2}
                value={form.auth_config_json}
                onChange={(e) => setForm({ ...form, auth_config_json: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          )}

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
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Save MCP
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
