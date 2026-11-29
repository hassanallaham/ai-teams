import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { apiRequest } from '../api';

export function DocsPage() {
  const [files, setFiles] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string>('USER_MANUAL.md');
  const [content, setContent] = useState<string>('');

  useEffect(() => {
    apiRequest<{ files: string[] }>('/api/docs')
      .then((res) => {
        setFiles(res.files);
        if (res.files.length > 0 && !res.files.includes(activeFile)) {
          setActiveFile(res.files[0]);
        }
      })
      .catch(() => undefined);
  }, [activeFile]);

  useEffect(() => {
    if (!activeFile) return;
    apiRequest<{ content: string }>(`/api/docs/${encodeURIComponent(activeFile)}`)
      .then((res) => setContent(res.content))
      .catch(() => setContent('Unable to load document.'));
  }, [activeFile]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Documentation</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            User manual, developer guide, and API reference served directly from /docs.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md">
          {files.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setActiveFile(f)}
              className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                activeFile === f
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {f.replace('.md', '').replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      <article className="p-6 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg prose prose-sm dark:prose-invert max-w-none">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
      </article>
    </div>
  );
}
