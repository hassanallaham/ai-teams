import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { AgentRecord, MemoryRecord, PaginatedResponse } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';
import { RelationLink } from '../components/ui/RelationLink';
import { RelationOption, RelationSelect } from '../components/ui/RelationSelect';

export function MemoriesPage() {
  const [rows, setRows] = useState<MemoryRecord[]>([]);
  const [agentOptions, setAgentOptions] = useState<RelationOption[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [agentId, setAgentId] = useState<number | null>(null);
  const [category, setCategory] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [memo, setMemo] = useState('');

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, include_deleted: includeDeleted });
      const res = await apiRequest<PaginatedResponse<MemoryRecord>>(`/api/memories${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search, includeDeleted]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    apiRequest<PaginatedResponse<AgentRecord>>('/api/agents?pageSize=100')
      .then((res) => setAgentOptions(res.data.map((a) => ({ id: a.id, label: a.name, subtitle: a.description }))))
      .catch(() => undefined);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentId) return;
    const tags = tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = { agent: agentId, category: category.trim() || null, tags, memo };
    if (editingId) {
      await apiRequest(`/api/memories/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await apiRequest('/api/memories', { method: 'POST', body: JSON.stringify(payload) });
    }
    setModalOpen(false);
    await loadRows();
  };

  const handleSoftDelete = async (id: number) => {
    await apiRequest(`/api/memories/${id}`, { method: 'DELETE' });
    await loadRows();
  };

  const handleRestore = async (id: number) => {
    await apiRequest(`/api/memories/${id}/restore`, { method: 'POST' });
    await loadRows();
  };

  const handlePurge = async (id: number) => {
    await apiRequest(`/api/memories/${id}/purge`, { method: 'DELETE' });
    await loadRows();
  };

  const columns: ColumnDef<MemoryRecord>[] = [
    {
      key: 'memo',
      header: 'Memory',
      render: (r) => (
        <div>
          <div className={`text-sm ${r.deleted_at ? 'line-through text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {r.memo}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {r.category || 'Uncategorized'}
            {r.tags.length > 0 ? ` · ${r.tags.join(', ')}` : ''}
            {r.deleted_at ? ' · Soft-Deleted' : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'agent',
      header: 'Agent',
      render: (r) => <RelationLink to={`/agents?focus=${r.agent}`} label={r.agent_name || `Agent #${r.agent}`} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          {r.deleted_at ? (
            <>
              <button
                type="button"
                onClick={() => void handleRestore(r.id)}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore
              </button>
              <button
                type="button"
                onClick={() => void handlePurge(r.id)}
                className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                title="Purge permanently"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditingId(r.id);
                  setAgentId(r.agent);
                  setCategory(r.category || '');
                  setTagsText(r.tags.join(', '));
                  setMemo(r.memo);
                  setModalOpen(true);
                }}
                className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleSoftDelete(r.id)}
                className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                title="Soft Delete"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Agent Memories</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Persistent agent memories managed directly or via memories_agent, with soft-delete recovery.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setAgentId(null);
            setCategory('');
            setTagsText('');
            setMemo('');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Memory
        </button>
      </div>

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
        searchPlaceholder="Search memories by text, category, or tags..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            <button
              type="button"
              onClick={() => {
                setIncludeDeleted(false);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                !includeDeleted ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-500'
              }`}
            >
              Active
            </button>
            <button
              type="button"
              onClick={() => {
                setIncludeDeleted(true);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                includeDeleted ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm' : 'text-slate-500'
              }`}
            >
              Include Deleted
            </button>
          </div>
        }
        emptyTitle="No memories stored"
        emptyDescription="Memories added manually or by agents via add_memory / remind_me appear here."
      />

      <ModalDrawer open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Edit Memory' : 'Add Memory'}>
        <form onSubmit={handleSave} className="space-y-4">
          <RelationSelect
            label="Agent"
            required
            options={agentOptions}
            value={agentId}
            onChange={setAgentId}
            placeholder="Select agent..."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. architecture"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tags (comma separated)</label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="sqlite, workflow"
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Memo *</label>
            <textarea
              required
              rows={4}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700">
              Save Memory
            </button>
          </div>
        </form>
      </ModalDrawer>
    </div>
  );
}
