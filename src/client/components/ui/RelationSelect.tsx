import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface RelationOption {
  id: number;
  label: string;
  subtitle?: string | null;
}

interface RelationSelectProps {
  label: string;
  options: RelationOption[];
  value: number | null;
  onChange: (nextId: number | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  required?: boolean;
}

/**
 * Filterable relation dropdown combobox so users select related records by name/description
 * rather than ever remembering numeric IDs.
 */
export function RelationSelect({
  label,
  options,
  value,
  onChange,
  placeholder = 'Type to search...',
  allowClear = false,
  required = false,
}: RelationSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const selected = useMemo(() => options.find((o) => o.id === value) || null, [options, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.subtitle || '').toLowerCase().includes(q)
    );
  }, [options, query]);

  return (
    <div ref={containerRef} className="relative">
      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-left text-slate-900 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        >
          <span className="truncate">
            {selected ? selected.label : <span className="text-slate-400">{placeholder}</span>}
          </span>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
        {allowClear && value !== null && (
          <button
            type="button"
            onClick={() => onChange(null)}
            title="Clear selection"
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-40 mt-1 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-lg overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by characters..."
              className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
            />
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">No matching records.</div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onChange(opt.id);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                      isSelected ? 'bg-blue-50/70 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400' : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{opt.label}</div>
                      {opt.subtitle && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{opt.subtitle}</div>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface MultiRelationSelectProps {
  label: string;
  options: RelationOption[];
  values: number[];
  onChange: (nextIds: number[]) => void;
  placeholder?: string;
}

/**
 * Filterable multi-select relation list for assigning Tools, Skills, MCPs, or Workers.
 */
export function MultiRelationSelect({
  label,
  options,
  values,
  onChange,
  placeholder = 'Filter available items...',
}: MultiRelationSelectProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.subtitle || '').toLowerCase().includes(q)
    );
  }, [options, query]);

  const toggle = (id: number) => {
    if (values.includes(id)) {
      onChange(values.filter((v) => v !== id));
    } else {
      onChange([...values, id]);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {values.length} selected
        </span>
      </div>
      <div className="border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-950 overflow-hidden">
        <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none"
          />
        </div>
        <div className="max-h-44 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {filtered.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">No matching options.</div>
          ) : (
            filtered.map((opt) => {
              const checked = values.includes(opt.id);
              return (
                <label
                  key={opt.id}
                  className="flex items-start gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-800/40"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(opt.id)}
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{opt.label}</div>
                    {opt.subtitle && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{opt.subtitle}</div>
                    )}
                  </div>
                </label>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
