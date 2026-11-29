import 'dotenv/config';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { initializeSchema } from './src/server/db/schema';
import { seedDatabase } from './src/server/db/seed';
import { isSqliteVecLoaded } from './src/server/db/connection';
import { startToolsWatcher, syncToolsDirectory } from './src/server/services/toolRegistry';
import providersAndLlmsRouter from './src/server/routes/providersAndLlms';
import toolsMcpsSkillsRouter from './src/server/routes/toolsMcpsSkills';
import agentsAndTeamsRouter from './src/server/routes/agentsAndTeams';
import memoriesSessionsSettingsRouter from './src/server/routes/memoriesSessionsSettings';

const PORT = Number(process.env.PORT || 3000);

async function bootstrap(): Promise<void> {
  // 1. Initialize SQLite schema, sync /tools directory, seed defaults, and watch /tools
  await initializeSchema();
  const toolSync = await syncToolsDirectory();
  await seedDatabase();
  startToolsWatcher();

  console.log(
    `[ai-teams] SQLite ready (sqlite-vec: ${isSqliteVecLoaded() ? 'loaded' : 'standby'}), tools synced: ${toolSync.synced}`
  );

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  // 2. Mount REST & SSE API routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, sqlite_vec: isSqliteVecLoaded() });
  });

  app.use('/api', providersAndLlmsRouter);
  app.use('/api', toolsMcpsSkillsRouter);
  app.use('/api', agentsAndTeamsRouter);
  app.use('/api', memoriesSessionsSettingsRouter);

  // Centralized API error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api-error]', err);
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: err.message || 'Unexpected server error',
      },
    });
  });

  // 3. Vite dev middleware or production static serving on Port 3000
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ai-teams] Server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[ai-teams] Fatal startup error:', err);
  process.exit(1);
});
