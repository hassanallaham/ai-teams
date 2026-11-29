import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './client/components/AppShell';
import { SessionsChatPage } from './client/pages/SessionsChatPage';
import { TeamsPage } from './client/pages/TeamsPage';
import { AgentsPage } from './client/pages/AgentsPage';
import { MemoriesPage } from './client/pages/MemoriesPage';
import { ToolsPage } from './client/pages/ToolsPage';
import { McpsPage } from './client/pages/McpsPage';
import { SkillsPage } from './client/pages/SkillsPage';
import { ProvidersPage } from './client/pages/ProvidersPage';
import { LlmsPage } from './client/pages/LlmsPage';
import { SettingsPage } from './client/pages/SettingsPage';
import { DocsPage } from './client/pages/DocsPage';

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('ai-teams-theme') : null;
    return saved === 'light' ? 'light' : 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('ai-teams-theme', theme);
  }, [theme]);

  return (
    <BrowserRouter>
      <AppShell
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      >
        <Routes>
          <Route path="/" element={<Navigate to="/sessions" replace />} />
          <Route path="/sessions" element={<SessionsChatPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/memories" element={<MemoriesPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/mcps" element={<McpsPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/providers" element={<ProvidersPage />} />
          <Route path="/llms" element={<LlmsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/docs" element={<DocsPage />} />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}
