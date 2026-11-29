import React, { useCallback, useEffect, useState } from 'react';
import { Code2, RefreshCw } from 'lucide-react';
import { PaginatedResponse, ToolRecord } from '../../shared/types';
import { apiRequest, buildQueryString } from '../api';
import { ColumnDef, DataTable } from '../components/ui/DataTable';
import { ModalDrawer } from '../components/ui/ModalDrawer';

export function ToolsPage() {
  const [rows, setRows] = useState<ToolRecord[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [page, setPage] = useState(1);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [inspectTool, setInspectTool] = useState<ToolRecord | null>(null);

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryString({ page, pageSize: 10, search, is_active: activeFilter });
      const res = await apiRequest<PaginatedResponse<ToolRecord>>(`/api/tools${qs}`);
      setRows(res.data);
      setPagination(res.pagination);
    } finally {
      setLoading(false);
    }
  }, [page, search, activeFilter]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const handleSync = async () => {
    const res = await apiRequest<{ synced: number; deactivated: number }>('/api/tools/sync', { method: 'POST' });
    setSyncMsg(`Synced ${res.synced} active tool file(s) from /tools (${res.deactivated} deactivated).`);
    await loadRows();
  };

  const columns: ColumnDef<ToolRecord>[] = [
    {
      key: 'name',
      header: 'Tool Name',
      render: (r) => (
        <div>
          <div className="font-mono font-medium text-slate-900 dark:text-slate-100">{r.name}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {r.source} · {r.is_active ? 'Active' : 'Inactive'} ·{' '}
            {r.require_approval ? 'Requires Approval' : 'Auto-Run'}
          </div>
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Description',
      render: (r) => <span className="text-xs text-slate-600 dark:text-slate-300">{r.description}</span>,
    },
    {
      key: 'file_path',
      header: 'Source File',
      render: (r) => <span className="font-mono text-xs text-slate-500">{r.file_path || '—'}</span>,
    },
    {
      key: 'actions',
      header: 'Schema',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={() => setInspectTool(r)}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Code2 className="w-3.5 h-3.5" />
          Inspect
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Watched Tools</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Automatically synced on startup and live file changes in the /tools directory.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSync()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Resync Directory
        </button>
      </div>

      {syncMsg && (
        <div className="px-4 py-2.5 text-xs rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          {syncMsg}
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
        searchPlaceholder="Search tools by name or description..."
        filters={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-md">
            {[
              { val: '', label: 'All' },
              { val: 'true', label: 'Active' },
              { val: 'false', label: 'Inactive' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setActiveFilter(item.val);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  activeFilter === item.val
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        }
        emptyTitle="No tools found"
        emptyDescription="Add TypeScript/JavaScript tool modules inside /tools to register them automatically."
      />

      <ModalDrawer
        open={Boolean(inspectTool)}
        onClose={() => setInspectTool(null)}
        title={inspectTool ? `Tool Schema: ${inspectTool.name}` : ''}
        subtitle={inspectTool?.description}
      >
        {inspectTool && (
          <div className="space-y-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Approval Gate: <strong className="text-slate-900 dark:text-slate-100">{inspectTool.require_approval ? 'Required' : 'Automatic'}</strong>
              {' · '}
              File: <span className="font-mono">{inspectTool.file_path}</span>
            </div>
            <pre className="p-3 rounded-md bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto border border-slate-800">
              {JSON.stringify(JSON.parse(inspectTool.inputs_schema_json || '{}'), null, 2)}
            </pre>
          </div>
        )}
      </ModalDrawer>
    </div>
  );
}
