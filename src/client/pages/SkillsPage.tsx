import React, { useCallback, useEffect, useState } from 'react';
import { Download, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { PaginatedResponse, SkillRecord } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';

interface SkillFormState {
  name: string;
  description: string;
  content: string;
  version: string;
  is_enabled: boolean;
}

const EMPTY_FORM: SkillFormState = {
  name: '',
  description: '',
  content: '',
  version: '1.0.0',
  is_enabled: true,
};

export function SkillsPage() {
  const [rows, setRows] = useState<SkillRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<SkillFormState>(EMPTY_FORM);
  const [importUrl, setImportUrl] = useState('');
  const [importName, setImportName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, source_type: sourceFilter });
      const res = await apiRequest<PaginatedResponse<SkillRecord>>(`/api/skills${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search, sourceFilter]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const payload = { ...form, source_type: 'manual' };
      if (editingId) {
        await apiRequest(`/api/skills/${editingId}`, { method: 'PUT', body: JSON.stringify(form) });
      } else {
        await apiRequest('/api/skills', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/api/skills/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: importUrl.trim(), name: importName.trim() || undefined }),
      });
      setImportModalOpen(false);
      setImportUrl('');
      setImportName('');
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleRefresh = async (row: SkillRecord) => {
    try {
      await apiRequest(`/api/skills/${row.id}/refresh`, { method: 'POST' });
      await loadRows();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleDelete = async (row: SkillRecord) => {
    await apiRequest(`/api/skills/${row.id}`, { method: 'DELETE' });
    await loadRows();
  };

  const columns: ColumnDef<SkillRecord>[] = [
    {
      key: 'name',
      header: 'Skill',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {r.source_type === 'url' ? 'Internet URL' : 'Manual'} · v{r.version} · {r.is_enabled ? 'Enabled' : 'Disabled'}
          </div>
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Description',
      render: (r) => <span className="text-xs text-slate-600 dark:text-slate-300">{r.description || '—'}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1.5">
          {r.source_type === 'url' && (
            <button
              type="button"
              onClick={() => void handleRefresh(r)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setEditingId(r.id);
              setForm({
                name: r.name,
                description: r.description || '',
                content: r.content,
                version: r.version,
                is_enabled: r.is_enabled,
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
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Skills Library</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Create reusable Markdown skills manually or download them from remote URLs.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setImportModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Import from URL
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm(EMPTY_FORM);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Skill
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
        searchPlaceholder="Search skills..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {[
              { val: '', label: 'All' },
              { val: 'manual', label: 'Manual' },
              { val: 'url', label: 'URL Imported' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setSourceFilter(item.val);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  sourceFilter === item.val
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
        emptyTitle="No skills yet"
        emptyDescription="Author a skill manually or import Markdown instructions from an internet URL."
      />

      <ModalDrawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Skill' : 'Create Manual Skill'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Version</label>
              <input
                value={form.version}
                onChange={(e) => setForm({ ...form, version: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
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

          <div>
            <label className="block text-xs font-medium mb-1">Skill Instructions (Markdown) *</label>
            <textarea
              required
              rows={8}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_enabled}
              onChange={(e) => setForm({ ...form, is_enabled: e.target.checked })}
            />
            Enabled
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Save Skill
            </button>
          </div>
        </form>
      </ModalDrawer>

      <ModalDrawer open={importModalOpen} onClose={() => setImportModalOpen(false)} title="Import Skill from URL">
        <form onSubmit={handleImportUrl} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Remote Markdown / Skill URL *</label>
            <input
              required
              type="url"
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="https://raw.githubusercontent.com/.../SKILL.md"
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Custom Name (optional)</label>
            <input
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setImportModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Download & Save
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
