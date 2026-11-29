import fs from 'fs';
import path from 'path';
import knex, { Knex } from 'knex';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';

/**
 * Resolves the SQLite database file path, ensuring its parent directory exists.
 */
const dbPath = path.resolve(process.cwd(), process.env.AI_TEAMS_DB_PATH || './data/ai-teams.sqlite');
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let vecLoaded = false;

/**
 * Shared Knex instance backed by better-sqlite3.
 * Enables foreign keys, WAL concurrency mode, and loads sqlite-vec on connection creation.
 */
export const db: Knex = knex({
  client: 'better-sqlite3',
  connection: {
    filename: dbPath,
  },
  useNullAsDefault: true,
  pool: {
    afterCreate: (conn: Database.Database, done: (err: Error | null, conn: Database.Database) => void) => {
      try {
        conn.pragma('foreign_keys = ON');
        conn.pragma('journal_mode = WAL');
        conn.pragma('synchronous = NORMAL');
        if (!vecLoaded) {
          try {
            sqliteVec.load(conn);
            vecLoaded = true;
          } catch (vecErr) {
            // sqlite-vec is primarily required for V2 RAG; log non-fatally if binary is unavailable
            console.warn('[db] sqlite-vec extension load skipped:', (vecErr as Error).message);
          }
        }
        done(null, conn);
      } catch (err) {
        done(err as Error, conn);
      }
    },
  },
});

export function isSqliteVecLoaded(): boolean {
  return vecLoaded;
}

export function getDatabasePath(): string {
  return dbPath;
}
