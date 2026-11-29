import express from 'express';
import cors from 'cors';
import { db } from '../../src/server/db/connection';
import { initializeSchema } from '../../src/server/db/schema';
import { seedDatabase } from '../../src/server/db/seed';
import { syncToolsDirectory } from '../../src/server/services/toolRegistry';
import providersAndLlmsRouter from '../../src/server/routes/providersAndLlms';
import toolsMcpsSkillsRouter from '../../src/server/routes/toolsMcpsSkills';
import agentsAndTeamsRouter from '../../src/server/routes/agentsAndTeams';
import memoriesSessionsSettingsRouter from '../../src/server/routes/memoriesSessionsSettings';

let initialized = false;

export async function ensureTestDbReady(): Promise<void> {
  if (initialized) return;
  await initializeSchema();
  await syncToolsDirectory();
  await seedDatabase();
  initialized = true;
}

export function createTestExpressApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api', providersAndLlmsRouter);
  app.use('/api', toolsMcpsSkillsRouter);
  app.use('/api', agentsAndTeamsRouter);
  app.use('/api', memoriesSessionsSettingsRouter);
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
    }
  );
  return app;
}

export { db };
